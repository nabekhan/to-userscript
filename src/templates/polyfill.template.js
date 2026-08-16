// -- Polyfill Implementation
const TO_USERSCRIPT_STORAGE_CHANGE_LISTENERS = new Map();

function buildPolyfill({ isBackground = false, isOtherPage = false } = {}) {
  // Generate a unique context ID for this polyfill instance
  const contextType = isBackground
    ? "background"
    : isOtherPage
      ? "options"
      : "content";
  const contextId = `${contextType}_${Math.random()
    .toString(36)
    .substring(2, 15)}`;

  function _stableNumericId(value) {
    let hash = 2166136261;
    for (const character of String(value)) {
      hash ^= character.codePointAt(0);
      hash = Math.imul(hash, 16777619);
    }
    return ((hash >>> 0) % 1_000_000_000) + 1;
  }

  const runtimeId =
    typeof INJECTED_MANIFEST !== "undefined" && INJECTED_MANIFEST?._id
      ? String(INJECTED_MANIFEST._id)
      : "converted-extension";
  const currentLocation =
    typeof CURRENT_LOCATION === "string"
      ? CURRENT_LOCATION
      : String(window.location?.href || "");
  const currentTabId = _stableNumericId(`${runtimeId}:${currentLocation}`);
  let nextSyntheticTabId = currentTabId + 1;
  let nextSyntheticNotificationId = 1;
  let nextSyntheticMenuId = 1;

  function _unsupportedApiError(apiPath) {
    const error = new Error(
      `Unsupported WebExtension API in converted userscript: chrome.${apiPath}`,
    );
    error.name = "NotSupportedError";
    return error;
  }

  const _unsupportedMethod = (apiPath) => () => {
    throw _unsupportedApiError(apiPath);
  };
  const _unsupportedEvent = (apiPath) =>
    Object.freeze({
      addListener: _unsupportedMethod(`${apiPath}.addListener`),
      removeListener: _unsupportedMethod(`${apiPath}.removeListener`),
      hasListener: _unsupportedMethod(`${apiPath}.hasListener`),
      hasListeners: _unsupportedMethod(`${apiPath}.hasListeners`),
    });
  const _unsupportedNamespace = (
    apiPath,
    methodNames = [],
    eventNames = [],
  ) => {
    const namespace = {};
    for (const methodName of methodNames) {
      namespace[methodName] = _unsupportedMethod(`${apiPath}.${methodName}`);
    }
    for (const eventName of eventNames) {
      namespace[eventName] = _unsupportedEvent(`${apiPath}.${eventName}`);
    }
    return Object.freeze(namespace);
  };

  function _withOptionalCallback(promise, callback, apiPath) {
    if (callback === undefined) return promise;
    if (typeof callback !== "function") {
      throw new TypeError(`chrome.${apiPath} callback must be a function`);
    }
    promise.then(
      (result) => callback(result),
      (error) => {
        _error(`chrome.${apiPath} failed:`, error);
        callback(undefined);
      },
    );
    return undefined;
  }

  const IS_IFRAME = "{{IS_IFRAME}}" === "true";
  const BUS = (function () {
    const busType = IS_IFRAME ? "iframe" : "page";
    const busKey = `{{SCRIPT_ID}}:${busType}`;
    if (!TO_USERSCRIPT_EVENT_BUSES.has(busKey)) {
      TO_USERSCRIPT_EVENT_BUSES.set(
        busKey,
        createEventBus("{{SCRIPT_ID}}", busType),
      );
    }
    return TO_USERSCRIPT_EVENT_BUSES.get(busKey);
  })();
  const RUNTIME = createRuntime(isBackground ? "background" : "tab", BUS, {
    extensionId: runtimeId,
    tabId: currentTabId,
    url: currentLocation,
  });
  const storageListenerKey = `${runtimeId}:${IS_IFRAME ? "iframe" : "page"}`;
  if (!TO_USERSCRIPT_STORAGE_CHANGE_LISTENERS.has(storageListenerKey)) {
    TO_USERSCRIPT_STORAGE_CHANGE_LISTENERS.set(storageListenerKey, new Set());
  }
  const storageChangeDispatchListeners =
    TO_USERSCRIPT_STORAGE_CHANGE_LISTENERS.get(storageListenerKey);
  const storageGlobalChangeWrappers = new Map();
  const contextMenuItems = new Map();
  const contextMenuClickListeners = new Set();
  const notificationItems = new Map();
  function broadcastStorageChange(changes, areaName) {
    if (Object.keys(changes).length === 0) return;
    storageChangeDispatchListeners.forEach((listener) => {
      try {
        listener(changes, areaName);
      } catch (error) {
        _error("Error in storage.onChanged listener:", error);
      }
    });
  }

  function _storageValuesEqual(left, right) {
    if (Object.is(left, right)) return true;
    try {
      return JSON.stringify(left) === JSON.stringify(right);
    } catch {
      return false;
    }
  }

  function _withStorageCallback(promise, callback, fallbackValue) {
    if (typeof callback !== "function") return promise;
    promise.then(
      (result) => {
        try {
          callback(result);
        } catch (error) {
          _error("Error in storage callback:", error);
        }
      },
      (error) => {
        _error("Storage operation failed:", error);
        try {
          callback(fallbackValue);
        } catch (callbackError) {
          _error("Error in failed storage callback:", callbackError);
        }
      },
    );
    return undefined;
  }

  const storagePhysicalPrefix = `__to_userscript_storage__:${runtimeId}:`;

  function _storageAreaPrefix(areaName) {
    return `${storagePhysicalPrefix}${areaName}:`;
  }

  function _storagePhysicalKey(areaName, logicalKey) {
    if (typeof logicalKey !== "string") {
      throw new TypeError("storage keys must be strings");
    }
    return `${_storageAreaPrefix(areaName)}${logicalKey}`;
  }

  function _defineStorageValue(target, key, value) {
    Object.defineProperty(target, key, {
      configurable: true,
      enumerable: true,
      writable: true,
      value,
    });
  }

  async function _storageAreaGet(areaName, keys) {
    if (keys === null || keys === undefined) {
      const prefix = _storageAreaPrefix(areaName);
      const storedValues = await _storageGet(null);
      const result = {};
      for (const [physicalKey, value] of Object.entries(storedValues)) {
        if (physicalKey.startsWith(prefix)) {
          _defineStorageValue(result, physicalKey.slice(prefix.length), value);
        }
      }
      return result;
    }

    let logicalKeys;
    let defaults = null;
    if (typeof keys === "string") {
      logicalKeys = [keys];
    } else if (Array.isArray(keys)) {
      if (keys.some((key) => typeof key !== "string")) {
        throw new TypeError("storage.get keys must be strings");
      }
      logicalKeys = keys;
    } else if (typeof keys === "object") {
      logicalKeys = Object.keys(keys);
      defaults = keys;
    } else {
      throw new TypeError(
        "storage.get requires null, a string, a string array, or a defaults object",
      );
    }

    const physicalRequest = defaults ? {} : [];
    for (const logicalKey of logicalKeys) {
      const physicalKey = _storagePhysicalKey(areaName, logicalKey);
      if (defaults) {
        _defineStorageValue(physicalRequest, physicalKey, defaults[logicalKey]);
      } else {
        physicalRequest.push(physicalKey);
      }
    }

    const storedValues = await _storageGet(physicalRequest);
    const result = {};
    for (const logicalKey of logicalKeys) {
      const physicalKey = _storagePhysicalKey(areaName, logicalKey);
      if (Object.prototype.hasOwnProperty.call(storedValues, physicalKey)) {
        _defineStorageValue(result, logicalKey, storedValues[physicalKey]);
      }
    }
    return result;
  }

  function _storageAreaSet(areaName, items) {
    const physicalItems = {};
    for (const key of Object.keys(items)) {
      _defineStorageValue(
        physicalItems,
        _storagePhysicalKey(areaName, key),
        items[key],
      );
    }
    return _storageSet(physicalItems);
  }

  function _storageAreaRemove(areaName, keys) {
    return _storageRemove(
      keys.map((key) => _storagePhysicalKey(areaName, key)),
    );
  }

  async function _storageAreaClear(areaName) {
    const prefix = _storageAreaPrefix(areaName);
    const storedValues = await _storageGet(null);
    const physicalKeys = Object.keys(storedValues).filter((key) =>
      key.startsWith(prefix),
    );
    if (physicalKeys.length > 0) await _storageRemove(physicalKeys);
  }

  function _createStorageArea(areaName) {
    const areaChangeWrappers = new Map();
    return {
      get(keys, callback) {
        const promise = Promise.resolve().then(() =>
          _storageAreaGet(areaName, keys),
        );
        return _withStorageCallback(promise, callback, {});
      },
      set(items, callback) {
        const promise = (async () => {
          if (!items || typeof items !== "object" || Array.isArray(items)) {
            throw new TypeError("storage.set requires a plain object");
          }
          const keys = Object.keys(items);
          const previous =
            keys.length > 0 ? await _storageAreaGet(areaName, keys) : {};
          await _storageAreaSet(areaName, items);
          const changes = {};
          for (const key of keys) {
            const oldValue = previous[key];
            const newValue = items[key];
            if (!_storageValuesEqual(oldValue, newValue)) {
              changes[key] = { oldValue, newValue };
            }
          }
          broadcastStorageChange(changes, areaName);
        })();
        return _withStorageCallback(promise, callback);
      },
      remove(keys, callback) {
        const promise = (async () => {
          const keyList = typeof keys === "string" ? [keys] : keys;
          if (
            !Array.isArray(keyList) ||
            keyList.some((key) => typeof key !== "string")
          ) {
            throw new TypeError(
              "storage.remove requires a string or string array",
            );
          }
          const previous = await _storageAreaGet(areaName, keyList);
          await _storageAreaRemove(areaName, keyList);
          const changes = {};
          for (const key of keyList) {
            if (Object.prototype.hasOwnProperty.call(previous, key)) {
              changes[key] = { oldValue: previous[key], newValue: undefined };
            }
          }
          broadcastStorageChange(changes, areaName);
        })();
        return _withStorageCallback(promise, callback);
      },
      clear(callback) {
        const promise = (async () => {
          const previous = await _storageAreaGet(areaName, null);
          await _storageAreaClear(areaName);
          const changes = Object.fromEntries(
            Object.entries(previous).map(([key, oldValue]) => [
              key,
              { oldValue, newValue: undefined },
            ]),
          );
          broadcastStorageChange(changes, areaName);
        })();
        return _withStorageCallback(promise, callback);
      },
      // Modern WebExtension engines also expose onChanged on each
      // StorageArea. Reuse the extension-wide change bus, but preserve the
      // narrower one-argument callback contract and filter other areas.
      onChanged: {
        addListener(callback) {
          if (areaChangeWrappers.has(callback)) return;
          const wrapper = (changes, changedAreaName) => {
            if (changedAreaName === areaName) callback(changes);
          };
          areaChangeWrappers.set(callback, wrapper);
          storageChangeDispatchListeners.add(wrapper);
        },
        removeListener(callback) {
          const wrapper = areaChangeWrappers.get(callback);
          if (!wrapper) return;
          areaChangeWrappers.delete(callback);
          storageChangeDispatchListeners.delete(wrapper);
        },
        hasListener(callback) {
          return areaChangeWrappers.has(callback);
        },
        hasListeners() {
          return areaChangeWrappers.size > 0;
        },
      },
      // GM storage does not expose manager-level byte accounting, and its
      // serialization overhead is implementation-dependent. Returning a
      // logical JSON estimate would not implement WebExtension quota semantics.
      getBytesInUse: _unsupportedMethod(`storage.${areaName}.getBytesInUse`),
      setAccessLevel: _unsupportedMethod(`storage.${areaName}.setAccessLevel`),
    };
  }

  function _createUnsupportedStorageArea(areaName) {
    return _unsupportedNamespace(`storage.${areaName}`, [
      "get",
      "set",
      "remove",
      "clear",
      "getBytesInUse",
      "setAccessLevel",
    ]);
  }

  // --- Chrome polyfill
  let chrome = {
    extension: {
      getURL: (...args) => chrome.runtime.getURL(...args),
      connect: (...args) => RUNTIME.connect(...args),
      sendMessage: (...args) => RUNTIME.sendMessage(...args),
      onConnect: RUNTIME.onConnect,
      onMessage: RUNTIME.onMessage,
      isAllowedIncognitoAccess: _unsupportedMethod(
        "extension.isAllowedIncognitoAccess",
      ),
      isAllowedFileSchemeAccess: _unsupportedMethod(
        "extension.isAllowedFileSchemeAccess",
      ),
      getBackgroundPage: _unsupportedMethod("extension.getBackgroundPage"),
      getExtensionTabs: _unsupportedMethod("extension.getExtensionTabs"),
      getViews: _unsupportedMethod("extension.getViews"),
      sendRequest: _unsupportedMethod("extension.sendRequest"),
      setUpdateUrlData: _unsupportedMethod("extension.setUpdateUrlData"),
      onConnectExternal: _unsupportedEvent("extension.onConnectExternal"),
      onMessageExternal: _unsupportedEvent("extension.onMessageExternal"),
      onRequest: _unsupportedEvent("extension.onRequest"),
      onRequestExternal: _unsupportedEvent("extension.onRequestExternal"),
    },
    permissions: {
      request: _unsupportedMethod("permissions.request"),
      remove: _unsupportedMethod("permissions.remove"),
      contains: _unsupportedMethod("permissions.contains"),
      getAll: _unsupportedMethod("permissions.getAll"),
      onAdded: _unsupportedEvent("permissions.onAdded"),
      onRemoved: _unsupportedEvent("permissions.onRemoved"),
    },
    i18n: {
      getUILanguage: () => {
        return USED_LOCALE || "en";
      },
      getMessage: (key, substitutions = []) => {
        if (typeof substitutions === "string") {
          substitutions = [substitutions];
        }
        if (!Array.isArray(substitutions)) substitutions = [substitutions];
        const entry =
          typeof LOCALE_KEYS !== "undefined" ? LOCALE_KEYS[key] : null;
        if (!entry || typeof entry.message !== "string") return "";

        const placeholders = Object.fromEntries(
          Object.entries(entry.placeholders || {}).map(([name, value]) => [
            name.toLowerCase(),
            value,
          ]),
        );
        const expanded = entry.message.replace(
          /\$([a-z][a-z0-9_]*)\$/gi,
          (match, name) => {
            const placeholder = placeholders[name.toLowerCase()];
            return typeof placeholder?.content === "string"
              ? placeholder.content
              : match;
          },
        );
        return expanded.replace(/\$(\$|\d+)/g, (match, token) => {
          if (token === "$") return "$";
          const replacement = substitutions[Number(token) - 1];
          return replacement === undefined ? match : String(replacement);
        });
      },
      detectLanguage: _unsupportedMethod("i18n.detectLanguage"),
      getAcceptLanguages: _unsupportedMethod("i18n.getAcceptLanguages"),
      getPreferredSystemLanguages: _unsupportedMethod(
        "i18n.getPreferredSystemLanguages",
      ),
    },
    alarms: {
      onAlarm: _unsupportedEvent("alarms.onAlarm"),
      create: _unsupportedMethod("alarms.create"),
      get: _unsupportedMethod("alarms.get"),
      getAll: _unsupportedMethod("alarms.getAll"),
      clear: _unsupportedMethod("alarms.clear"),
      clearAll: _unsupportedMethod("alarms.clearAll"),
    },
    runtime: {
      ...RUNTIME,
      onInstalled: _unsupportedEvent("runtime.onInstalled"),
      onStartup: _unsupportedEvent("runtime.onStartup"),
      onSuspend: _unsupportedEvent("runtime.onSuspend"),
      onSuspendCanceled: _unsupportedEvent("runtime.onSuspendCanceled"),
      onConnectExternal: _unsupportedEvent("runtime.onConnectExternal"),
      onMessageExternal: _unsupportedEvent("runtime.onMessageExternal"),
      onBrowserUpdateAvailable: _unsupportedEvent(
        "runtime.onBrowserUpdateAvailable",
      ),
      onPerformanceWarning: _unsupportedEvent("runtime.onPerformanceWarning"),
      onRestartRequired: _unsupportedEvent("runtime.onRestartRequired"),
      onUpdateAvailable: _unsupportedEvent("runtime.onUpdateAvailable"),
      openOptionsPage: () => {
        if (typeof openOptionsPage === "function") {
          return openOptionsPage();
        } else if (
          IS_IFRAME &&
          typeof _getToUserscriptIframeBridge === "function"
        ) {
          _getToUserscriptIframeBridge().postMessage({
            __toUserscriptUi: true,
            channelToken: _getToUserscriptChannelToken(),
            action: "open-options",
          });
          return Promise.resolve();
        } else {
          _warn("openOptionsPage not available.");
          return Promise.resolve();
        }
      },
      getManifest: () => {
        // The manifest object will be injected into the scope where buildPolyfill is called
        if (typeof INJECTED_MANIFEST !== "undefined") {
          return JSON.parse(JSON.stringify(INJECTED_MANIFEST)); // Return deep copy
        }
        _warn("INJECTED_MANIFEST not found for chrome.runtime.getManifest");
        return { name: "Unknown", version: "0.0", manifest_version: 2 };
      },
      getURL: (path) => {
        if (!path) return "";
        if (path.startsWith("/")) {
          path = path.substring(1);
        }

        if (typeof _createAssetUrl === "function") {
          return _createAssetUrl(path);
        }

        _warn(
          `chrome.runtime.getURL fallback for '${path}'. Assets may not be available.`,
        );
        // Attempt a relative path resolution (highly context-dependent and likely wrong)
        try {
          if (window.location.protocol.startsWith("http")) {
            return new URL(path, window.location.href).toString();
          }
        } catch (e) {
          /* ignore error, fallback */
        }
        return path;
      },
      id: runtimeId,
      lastError: null,
      connectNative: _unsupportedMethod("runtime.connectNative"),
      sendNativeMessage: _unsupportedMethod("runtime.sendNativeMessage"),
      getBackgroundPage: _unsupportedMethod("runtime.getBackgroundPage"),
      getContexts: _unsupportedMethod("runtime.getContexts"),
      getContextId: _unsupportedMethod("runtime.getContextId"),
      getFrameId: _unsupportedMethod("runtime.getFrameId"),
      getPackageDirectoryEntry: _unsupportedMethod(
        "runtime.getPackageDirectoryEntry",
      ),
      reload: _unsupportedMethod("runtime.reload"),
      requestUpdateCheck: _unsupportedMethod("runtime.requestUpdateCheck"),
      restart: _unsupportedMethod("runtime.restart"),
      restartAfterDelay: _unsupportedMethod("runtime.restartAfterDelay"),
      setUninstallURL: _unsupportedMethod("runtime.setUninstallURL"),
      setUpdateURL: _unsupportedMethod("runtime.setUpdateURL"),
      getPlatformInfo: async () => {
        const platform = {
          os: "unknown",
          arch: "unknown",
          nacl_arch: "unknown",
        };

        if (typeof navigator !== "undefined") {
          const userAgent = navigator.userAgent.toLowerCase();
          if (userAgent.includes("mac")) platform.os = "mac";
          else if (userAgent.includes("win")) platform.os = "win";
          else if (userAgent.includes("linux")) platform.os = "linux";
          else if (userAgent.includes("android")) platform.os = "android";
          else if (userAgent.includes("ios")) platform.os = "ios";

          if (userAgent.includes("x86_64") || userAgent.includes("amd64")) {
            platform.arch = "x86-64";
          } else if (userAgent.includes("i386") || userAgent.includes("i686")) {
            platform.arch = "x86-32";
          } else if (userAgent.includes("arm")) {
            platform.arch = "arm";
          }
        }

        return platform;
      },
      getBrowserInfo: async () => {
        const info = {
          name: "unknown",
          version: "unknown",
          buildID: "unknown",
        };

        if (typeof navigator !== "undefined") {
          const userAgent = navigator.userAgent;
          if (userAgent.includes("Chrome")) {
            info.name = "Chrome";
            const match = userAgent.match(/Chrome\/([0-9.]+)/);
            if (match) info.version = match[1];
          } else if (userAgent.includes("Firefox")) {
            info.name = "Firefox";
            const match = userAgent.match(/Firefox\/([0-9.]+)/);
            if (match) info.version = match[1];
          } else if (userAgent.includes("Safari")) {
            info.name = "Safari";
            const match = userAgent.match(/Version\/([0-9.]+)/);
            if (match) info.version = match[1];
          }
        }

        return info;
      },
    },
    storage: {
      local: _createStorageArea("local"),
      // This remains device-local GM storage rather than browser sync, but it
      // has a separate physical keyspace so local operations cannot cross it.
      sync: _createStorageArea("sync"),
      onChanged: {
        addListener(callback) {
          if (storageGlobalChangeWrappers.has(callback)) return;
          const wrapper = (changes, areaName) => callback(changes, areaName);
          storageGlobalChangeWrappers.set(callback, wrapper);
          storageChangeDispatchListeners.add(wrapper);
        },
        removeListener(callback) {
          const wrapper = storageGlobalChangeWrappers.get(callback);
          if (!wrapper) return;
          storageGlobalChangeWrappers.delete(callback);
          storageChangeDispatchListeners.delete(wrapper);
        },
        hasListener(callback) {
          return storageGlobalChangeWrappers.has(callback);
        },
        hasListeners() {
          return storageGlobalChangeWrappers.size > 0;
        },
      },
      managed: _createUnsupportedStorageArea("managed"),
      session: _createUnsupportedStorageArea("session"),
    },
    action: _unsupportedNamespace(
      "action",
      [
        "disable",
        "enable",
        "getBadgeBackgroundColor",
        "getBadgeText",
        "getBadgeTextColor",
        "getPopup",
        "getTitle",
        "getUserSettings",
        "isEnabled",
        "openPopup",
        "setBadgeBackgroundColor",
        "setBadgeText",
        "setBadgeTextColor",
        "setIcon",
        "setPopup",
        "setTitle",
      ],
      ["onClicked", "onUserSettingsChanged"],
    ),
    browserAction: _unsupportedNamespace(
      "browserAction",
      [
        "disable",
        "enable",
        "getBadgeBackgroundColor",
        "getBadgeText",
        "getBadgeTextColor",
        "getPopup",
        "getTitle",
        "isEnabled",
        "openPopup",
        "setBadgeBackgroundColor",
        "setBadgeText",
        "setBadgeTextColor",
        "setIcon",
        "setPopup",
        "setTitle",
      ],
      ["onClicked"],
    ),
    pageAction: _unsupportedNamespace(
      "pageAction",
      [
        "getPopup",
        "getTitle",
        "hide",
        "isShown",
        "openPopup",
        "setIcon",
        "setPopup",
        "setTitle",
        "show",
      ],
      ["onClicked"],
    ),
    bookmarks: _unsupportedNamespace(
      "bookmarks",
      [
        "create",
        "get",
        "getChildren",
        "getRecent",
        "getSubTree",
        "getTree",
        "move",
        "remove",
        "removeTree",
        "search",
        "update",
      ],
      [
        "onChanged",
        "onChildrenReordered",
        "onCreated",
        "onImportBegan",
        "onImportEnded",
        "onMoved",
        "onRemoved",
      ],
    ),
    commands: _unsupportedNamespace(
      "commands",
      ["getAll", "openShortcutSettings", "reset", "update"],
      ["onChanged", "onCommand"],
    ),
    declarativeNetRequest: _unsupportedNamespace(
      "declarativeNetRequest",
      [
        "getAvailableStaticRuleCount",
        "getDisabledRuleIds",
        "getDynamicRules",
        "getEnabledRulesets",
        "getMatchedRules",
        "getSessionRules",
        "isRegexSupported",
        "setExtensionActionOptions",
        "testMatchOutcome",
        "updateDynamicRules",
        "updateEnabledRulesets",
        "updateSessionRules",
        "updateStaticRules",
      ],
      ["onRuleMatchedDebug"],
    ),
    devtools: Object.freeze({
      inspectedWindow: _unsupportedNamespace("devtools.inspectedWindow", [
        "eval",
        "getResources",
        "reload",
      ]),
      network: _unsupportedNamespace(
        "devtools.network",
        ["getHAR"],
        ["onNavigated", "onRequestFinished"],
      ),
      panels: Object.freeze({
        ..._unsupportedNamespace(
          "devtools.panels",
          ["create", "openResource", "setOpenResourceHandler"],
          ["onThemeChanged"],
        ),
        elements: _unsupportedNamespace(
          "devtools.panels.elements",
          ["createSidebarPane"],
          ["onSelectionChanged"],
        ),
      }),
    }),
    history: _unsupportedNamespace(
      "history",
      [
        "addUrl",
        "deleteAll",
        "deleteRange",
        "deleteUrl",
        "getVisits",
        "search",
      ],
      ["onTitleChanged", "onVisited", "onVisitRemoved"],
    ),
    identity: _unsupportedNamespace(
      "identity",
      [
        "clearAllCachedAuthTokens",
        "getAccounts",
        "getAuthToken",
        "getProfileUserInfo",
        "getRedirectURL",
        "launchWebAuthFlow",
        "removeCachedAuthToken",
      ],
      ["onSignInChanged"],
    ),
    management: _unsupportedNamespace(
      "management",
      [
        "createAppShortcut",
        "generateAppForLink",
        "get",
        "getAll",
        "getPermissionWarningsById",
        "getPermissionWarningsByManifest",
        "getSelf",
        "installReplacement",
        "launchApp",
        "setEnabled",
        "setLaunchType",
        "uninstall",
        "uninstallSelf",
      ],
      ["onDisabled", "onEnabled", "onInstalled", "onUninstalled"],
    ),
    omnibox: _unsupportedNamespace(
      "omnibox",
      ["setDefaultSuggestion"],
      [
        "onDeleteSuggestion",
        "onInputCancelled",
        "onInputChanged",
        "onInputEntered",
        "onInputStarted",
      ],
    ),
    scripting: _unsupportedNamespace("scripting", [
      "executeScript",
      "getRegisteredContentScripts",
      "insertCSS",
      "registerContentScripts",
      "removeCSS",
      "unregisterContentScripts",
      "updateContentScripts",
    ]),
    sidePanel: _unsupportedNamespace(
      "sidePanel",
      [
        "close",
        "getLayout",
        "getOptions",
        "getPanelBehavior",
        "open",
        "setOptions",
        "setPanelBehavior",
      ],
      ["onClosed", "onOpened"],
    ),
    topSites: _unsupportedNamespace("topSites", ["get"]),
    idle: _unsupportedNamespace(
      "idle",
      ["getAutoLockDelay", "queryState", "setDetectionInterval"],
      ["onStateChanged"],
    ),
    sessions: _unsupportedNamespace(
      "sessions",
      [
        "forgetClosedTab",
        "forgetClosedWindow",
        "getDevices",
        "getRecentlyClosed",
        "restore",
      ],
      ["onChanged"],
    ),
    webNavigation: _unsupportedNamespace(
      "webNavigation",
      ["getAllFrames", "getFrame"],
      [
        "onBeforeNavigate",
        "onCommitted",
        "onCompleted",
        "onCreatedNavigationTarget",
        "onDOMContentLoaded",
        "onErrorOccurred",
        "onHistoryStateUpdated",
        "onReferenceFragmentUpdated",
        "onTabReplaced",
      ],
    ),
    webRequest: _unsupportedNamespace(
      "webRequest",
      ["filterResponseData", "handlerBehaviorChanged"],
      [
        "onAuthRequired",
        "onBeforeRedirect",
        "onBeforeRequest",
        "onBeforeSendHeaders",
        "onCompleted",
        "onErrorOccurred",
        "onHeadersReceived",
        "onResponseStarted",
        "onSendHeaders",
      ],
    ),
    cookies: {
      get: _unsupportedMethod("cookies.get"),
      getAll: _unsupportedMethod("cookies.getAll"),
      set: _unsupportedMethod("cookies.set"),
      remove: _unsupportedMethod("cookies.remove"),
      getAllCookieStores: _unsupportedMethod("cookies.getAllCookieStores"),
      getPartitionKey: _unsupportedMethod("cookies.getPartitionKey"),
      onChanged: _unsupportedEvent("cookies.onChanged"),
    },
    tabs: {
      query: (queryInfo = {}, callback) => {
        _warn("chrome.tabs.query polyfill only returns current tab info.");
        if (!queryInfo || typeof queryInfo !== "object") {
          throw new TypeError("chrome.tabs.query requires a query object");
        }
        const supportedQueryKeys = new Set([
          "active",
          "currentWindow",
          "highlighted",
          "lastFocusedWindow",
          "status",
          "windowId",
        ]);
        const unsupportedQueryKey = Object.keys(queryInfo).find(
          (key) => !supportedQueryKeys.has(key),
        );
        if (unsupportedQueryKey) {
          throw _unsupportedApiError(
            `tabs.query filter ${JSON.stringify(unsupportedQueryKey)}`,
          );
        }
        const currentTab = {
          id: currentTabId,
          url: currentLocation,
          active: true,
          highlighted: true,
          incognito: false,
          windowId: 1,
          status: "complete",
        };
        const isCompatibleQuery =
          (!Object.prototype.hasOwnProperty.call(queryInfo, "active") ||
            queryInfo.active === true) &&
          (!Object.prototype.hasOwnProperty.call(queryInfo, "currentWindow") ||
            queryInfo.currentWindow === true) &&
          (!Object.prototype.hasOwnProperty.call(queryInfo, "highlighted") ||
            queryInfo.highlighted === true) &&
          (!Object.prototype.hasOwnProperty.call(
            queryInfo,
            "lastFocusedWindow",
          ) ||
            queryInfo.lastFocusedWindow === true) &&
          (!Object.prototype.hasOwnProperty.call(queryInfo, "windowId") ||
            queryInfo.windowId === 1) &&
          (!Object.prototype.hasOwnProperty.call(queryInfo, "status") ||
            queryInfo.status === "complete");
        const promise = Promise.resolve(isCompatibleQuery ? [currentTab] : []);
        return _withOptionalCallback(promise, callback, "tabs.query");
      },
      get: (tabId, callback) => {
        const promise =
          tabId === currentTabId
            ? Promise.resolve({
                id: currentTabId,
                url: currentLocation,
                active: true,
                highlighted: true,
                incognito: false,
                windowId: 1,
                status: "complete",
              })
            : Promise.reject(
                _unsupportedApiError(
                  `tabs.get(${JSON.stringify(tabId)}): only the current tab is available`,
                ),
              );
        return _withOptionalCallback(promise, callback, "tabs.get");
      },
      getCurrent: (callback) => {
        const promise = Promise.resolve({
          id: currentTabId,
          url: currentLocation,
          active: true,
          highlighted: true,
          incognito: false,
          windowId: 1,
          status: "complete",
        });
        return _withOptionalCallback(promise, callback, "tabs.getCurrent");
      },
      create: (createProperties, callback) => {
        if (!createProperties || typeof createProperties !== "object") {
          throw new TypeError(
            "chrome.tabs.create requires a properties object",
          );
        }
        const { url, active = true } = createProperties;
        if (typeof url !== "string" || url.length === 0) {
          throw new TypeError("chrome.tabs.create requires a non-empty URL");
        }
        _log(`[Polyfill tabs.create] URL: ${url}`);
        if (typeof _openTab !== "function")
          throw new Error("_openTab not defined");
        const tabId = nextSyntheticTabId++;
        const promise = Promise.resolve(_openTab(url, active)).then(() => ({
          id: tabId,
          url,
          active,
          windowId: 1,
          status: "loading",
        }));
        return _withOptionalCallback(promise, callback, "tabs.create");
      },
      captureVisibleTab: _unsupportedMethod("tabs.captureVisibleTab"),
      connect: _unsupportedMethod("tabs.connect"),
      detectLanguage: _unsupportedMethod("tabs.detectLanguage"),
      discard: _unsupportedMethod("tabs.discard"),
      duplicate: _unsupportedMethod("tabs.duplicate"),
      executeScript: _unsupportedMethod("tabs.executeScript"),
      group: _unsupportedMethod("tabs.group"),
      getSelected: _unsupportedMethod("tabs.getSelected"),
      getZoom: _unsupportedMethod("tabs.getZoom"),
      getZoomSettings: _unsupportedMethod("tabs.getZoomSettings"),
      goBack: _unsupportedMethod("tabs.goBack"),
      goForward: _unsupportedMethod("tabs.goForward"),
      highlight: _unsupportedMethod("tabs.highlight"),
      insertCSS: _unsupportedMethod("tabs.insertCSS"),
      move: _unsupportedMethod("tabs.move"),
      print: _unsupportedMethod("tabs.print"),
      printPreview: _unsupportedMethod("tabs.printPreview"),
      reload: _unsupportedMethod("tabs.reload"),
      remove: _unsupportedMethod("tabs.remove"),
      removeCSS: _unsupportedMethod("tabs.removeCSS"),
      saveAsPDF: _unsupportedMethod("tabs.saveAsPDF"),
      sendMessage: _unsupportedMethod("tabs.sendMessage"),
      setZoom: _unsupportedMethod("tabs.setZoom"),
      setZoomSettings: _unsupportedMethod("tabs.setZoomSettings"),
      toggleReaderMode: _unsupportedMethod("tabs.toggleReaderMode"),
      ungroup: _unsupportedMethod("tabs.ungroup"),
      update: _unsupportedMethod("tabs.update"),
      onActivated: _unsupportedEvent("tabs.onActivated"),
      onUpdated: _unsupportedEvent("tabs.onUpdated"),
      onRemoved: _unsupportedEvent("tabs.onRemoved"),
      onReplaced: _unsupportedEvent("tabs.onReplaced"),
      onCreated: _unsupportedEvent("tabs.onCreated"),
      onMoved: _unsupportedEvent("tabs.onMoved"),
      onDetached: _unsupportedEvent("tabs.onDetached"),
      onAttached: _unsupportedEvent("tabs.onAttached"),
      onHighlighted: _unsupportedEvent("tabs.onHighlighted"),
      onZoomChange: _unsupportedEvent("tabs.onZoomChange"),
    },
    downloads: {
      download: _unsupportedMethod("downloads.download"),
      cancel: _unsupportedMethod("downloads.cancel"),
      acceptDanger: _unsupportedMethod("downloads.acceptDanger"),
      drag: _unsupportedMethod("downloads.drag"),
      erase: _unsupportedMethod("downloads.erase"),
      getFileIcon: _unsupportedMethod("downloads.getFileIcon"),
      open: _unsupportedMethod("downloads.open"),
      pause: _unsupportedMethod("downloads.pause"),
      removeFile: _unsupportedMethod("downloads.removeFile"),
      resume: _unsupportedMethod("downloads.resume"),
      search: _unsupportedMethod("downloads.search"),
      setShelfEnabled: _unsupportedMethod("downloads.setShelfEnabled"),
      setUiOptions: _unsupportedMethod("downloads.setUiOptions"),
      show: _unsupportedMethod("downloads.show"),
      showDefaultFolder: _unsupportedMethod("downloads.showDefaultFolder"),
      onChanged: _unsupportedEvent("downloads.onChanged"),
      onCreated: _unsupportedEvent("downloads.onCreated"),
      onDeterminingFilename: _unsupportedEvent(
        "downloads.onDeterminingFilename",
      ),
      onErased: _unsupportedEvent("downloads.onErased"),
    },
    windows: {
      create: _unsupportedMethod("windows.create"),
      get: _unsupportedMethod("windows.get"),
      getAll: _unsupportedMethod("windows.getAll"),
      getCurrent: _unsupportedMethod("windows.getCurrent"),
      getLastFocused: _unsupportedMethod("windows.getLastFocused"),
      remove: _unsupportedMethod("windows.remove"),
      update: _unsupportedMethod("windows.update"),
      onFocusChanged: _unsupportedEvent("windows.onFocusChanged"),
      onCreated: _unsupportedEvent("windows.onCreated"),
      onRemoved: _unsupportedEvent("windows.onRemoved"),
    },
    notifications: {
      create: (notificationId, options, callback) => {
        let id = notificationId;
        let notificationOptions = options;
        let completion = callback;
        if (notificationId && typeof notificationId === "object") {
          notificationOptions = notificationId;
          completion = typeof options === "function" ? options : callback;
          id = `notification_${nextSyntheticNotificationId++}`;
        }
        if (typeof id !== "string" || id.length === 0) {
          throw new TypeError(
            "notifications.create requires an ID or options object",
          );
        }
        if (!notificationOptions || typeof notificationOptions !== "object") {
          throw new TypeError("Notification options must be an object");
        }

        const promise = (async () => {
          const { title, message, iconUrl } = notificationOptions;
          if (!title || !message) {
            throw new TypeError("Notification must have title and message");
          }
          if (!("Notification" in window)) {
            throw _unsupportedApiError("notifications.create");
          }

          let permission = Notification.permission;
          if (permission === "default") {
            permission = await Notification.requestPermission();
          }
          if (permission !== "granted") {
            throw new Error("Notification permission was not granted");
          }

          const prior = notificationItems.get(id);
          if (prior) prior.close();
          const notification = new Notification(title, {
            body: message,
            icon: iconUrl,
            tag: id,
          });
          notification.addEventListener?.("close", () => {
            if (notificationItems.get(id) === notification) {
              notificationItems.delete(id);
            }
          });
          notificationItems.set(id, notification);
          return id;
        })();
        return _withOptionalCallback(
          promise,
          completion,
          "notifications.create",
        );
      },
      clear: (notificationId, callback) => {
        const promise = Promise.resolve().then(() => {
          const notification = notificationItems.get(notificationId);
          if (!notification) return false;
          notificationItems.delete(notificationId);
          notification.close();
          return true;
        });
        return _withOptionalCallback(promise, callback, "notifications.clear");
      },
      getAll: (callback) => {
        const promise = Promise.resolve(
          Object.fromEntries(
            [...notificationItems.keys()].map((id) => [id, true]),
          ),
        );
        return _withOptionalCallback(promise, callback, "notifications.getAll");
      },
      getPermissionLevel: (callback) => {
        const level =
          "Notification" in window && Notification.permission === "granted"
            ? "granted"
            : "denied";
        return _withOptionalCallback(
          Promise.resolve(level),
          callback,
          "notifications.getPermissionLevel",
        );
      },
      update: _unsupportedMethod("notifications.update"),
      onButtonClicked: _unsupportedEvent("notifications.onButtonClicked"),
      onClicked: _unsupportedEvent("notifications.onClicked"),
      onClosed: _unsupportedEvent("notifications.onClosed"),
      onPermissionLevelChanged: _unsupportedEvent(
        "notifications.onPermissionLevelChanged",
      ),
      onShown: _unsupportedEvent("notifications.onShown"),
    },
    contextMenus: {
      create: (createProperties, callback) => {
        try {
          if (!createProperties || typeof createProperties !== "object") {
            throw new Error("Context menu create properties must be an object");
          }

          const { id, title, contexts = ["page"], onclick } = createProperties;
          const menuId = id || `menu_${nextSyntheticMenuId++}`;

          if (!title || typeof title !== "string") {
            throw new Error("Context menu must have a title");
          }

          contextMenuItems.set(menuId, {
            id: menuId,
            title,
            contexts,
            onclick,
            enabled: createProperties.enabled !== false,
          });

          _log(
            `[ContextMenus] Created context menu item: ${title} (${menuId})`,
          );

          // Try to register a menu command as fallback
          if (typeof _registerMenuCommand === "function") {
            try {
              _registerMenuCommand(title, () => {
                const currentItem = contextMenuItems.get(menuId);
                if (!currentItem || currentItem.enabled === false) return;
                const info = {
                  menuItemId: menuId,
                  pageUrl: currentLocation,
                };
                const tab = {
                  id: currentTabId,
                  url: currentLocation,
                  active: true,
                  windowId: 1,
                };
                try {
                  currentItem.onclick?.(info, tab);
                  for (const listener of [...contextMenuClickListeners]) {
                    listener(info, tab);
                  }
                } catch (error) {
                  _error("Context-menu callback failed:", error);
                }
              });
            } catch (e) {
              _warn(
                "[ContextMenus] Failed to register as menu command:",
                e.message,
              );
            }
          }

          if (callback && typeof callback === "function") {
            setTimeout(() => callback(), 0);
          }

          return menuId;
        } catch (error) {
          _error("[ContextMenus] Error creating context menu:", error.message);
          if (callback && typeof callback === "function") {
            setTimeout(() => callback(), 0);
          }
          throw error;
        }
      },
      update: (id, updateProperties, callback) => {
        try {
          if (!contextMenuItems.has(id)) {
            throw new Error(`Context menu item not found: ${id}`);
          }

          const menuItem = contextMenuItems.get(id);
          Object.assign(menuItem, updateProperties);

          _log(`[ContextMenus] Updated context menu item: ${id}`);

          if (callback && typeof callback === "function") {
            setTimeout(() => callback(), 0);
          }
        } catch (error) {
          _error("[ContextMenus] Error updating context menu:", error.message);
          if (callback && typeof callback === "function") {
            setTimeout(() => callback(), 0);
          }
        }
      },
      remove: (menuItemId, callback) => {
        try {
          if (contextMenuItems.has(menuItemId)) {
            contextMenuItems.delete(menuItemId);
            _log(`[ContextMenus] Removed context menu item: ${menuItemId}`);
          } else {
            _warn(
              `[ContextMenus] Context menu item not found for removal: ${menuItemId}`,
            );
          }

          if (callback && typeof callback === "function") {
            setTimeout(() => callback(), 0);
          }
        } catch (error) {
          _error("[ContextMenus] Error removing context menu:", error.message);
          if (callback && typeof callback === "function") {
            setTimeout(() => callback(), 0);
          }
        }
      },
      removeAll: (callback) => {
        try {
          const count = contextMenuItems.size;
          contextMenuItems.clear();
          _log(`[ContextMenus] Removed all ${count} context menu items`);

          if (callback && typeof callback === "function") {
            setTimeout(() => callback(), 0);
          }
        } catch (error) {
          _error(
            "[ContextMenus] Error removing all context menus:",
            error.message,
          );
          if (callback && typeof callback === "function") {
            setTimeout(() => callback(), 0);
          }
        }
      },
      refresh: _unsupportedMethod("contextMenus.refresh"),
      onHidden: _unsupportedEvent("contextMenus.onHidden"),
      onShown: _unsupportedEvent("contextMenus.onShown"),
      onClicked: {
        addListener: (callback) => {
          contextMenuClickListeners.add(callback);
          _log("[ContextMenus] Added click listener");
        },
        removeListener: (callback) => {
          contextMenuClickListeners.delete(callback);
          _log("[ContextMenus] Removed click listener");
        },
        hasListener: (callback) => {
          return contextMenuClickListeners.has(callback);
        },
      },
    },
  };

  const tc = (fn) => {
    try {
      fn();
    } catch (e) {}
  };
  const loggingProxyHandler = (_key) => ({
    get(target, key, receiver) {
      tc(() => _log(`[${contextType}] [CHROME - ${_key}] Getting ${key}`));
      return Reflect.get(target, key, receiver);
    },
    set(target, key, value, receiver) {
      tc(() =>
        _log(`[${contextType}] [CHROME - ${_key}] Setting ${key} to ${value}`),
      );
      return Reflect.set(target, key, value, receiver);
    },
    has(target, key) {
      tc(() =>
        _log(`[${contextType}] [CHROME - ${_key}] Checking if ${key} exists`),
      );
      return Reflect.has(target, key);
    },
  });
  chrome = Object.fromEntries(
    Object.entries(chrome).map(([key, value]) => [
      key,
      new Proxy(value, loggingProxyHandler(key)),
    ]),
  );

  // Alias browser to chrome for common Firefox pattern
  const browser = new Proxy(chrome, loggingProxyHandler("browser"));

  const oldGlobalThis = globalThis;
  const oldWindow = window;
  const oldSelf = self;
  const oldGlobal = globalThis;
  const __globalsStorage = Object.create(null);

  const set = (k, v) => {
    __globalsStorage[k] = v;
  };
  const proxyHandler = {
    get(target, key, receiver) {
      if (key === Symbol.unscopables) return undefined;
      if (Object.prototype.hasOwnProperty.call(__globalsStorage, key)) {
        return __globalsStorage[key];
      }
      try {
        const out = Reflect.get(oldGlobalThis, key, oldGlobalThis);
        if (typeof out !== "function") return out;
        // Binding a constructor strips its static API (for example Object.keys
        // and Array.isArray). Keep constructor-like globals intact; bind true
        // window methods so Web IDL receiver checks see the real global.
        return Object.prototype.hasOwnProperty.call(out, "prototype")
          ? out
          : out.bind(oldGlobalThis);
      } catch (e) {
        return undefined;
      }
    },
    set(target, key, value, receiver) {
      try {
        tc(() => _log(`[${contextType}] Setting ${key} to ${value}`));
        if (
          typeof key === "string" &&
          (key === "location" ||
            key === "name" ||
            (key.startsWith("on") && Reflect.has(oldWindow, key)))
        ) {
          return Reflect.set(oldWindow, key, value, oldWindow);
        }
        set(key, value);
        return true;
      } catch (e) {
        _error("Error setting", key, value, e);
        try {
          set(key, value);
          return true;
        } catch (e) {
          _error("Error setting", key, value, e);
        }
        return false;
      }
    },
    deleteProperty(target, key) {
      return Reflect.deleteProperty(__globalsStorage, key);
    },
    has(target, key) {
      try {
        return (
          key !== Symbol.unscopables &&
          (Object.prototype.hasOwnProperty.call(__globalsStorage, key) ||
            Reflect.has(oldGlobalThis, key) ||
            Reflect.has(oldWindow, key))
        );
      } catch (e) {
        _error("Error has", key, e);
        try {
          return false;
        } catch (e) {
          _error("Error has", key, e);
        }
        return false;
      }
    },
    getOwnPropertyDescriptor(target, key) {
      try {
        if (key in __globalsStorage) {
          return {
            configurable: true,
            enumerable: true,
            writable: true,
            value: __globalsStorage[key],
          };
        }
        if (Reflect.has(oldGlobalThis, key) || Reflect.has(oldWindow, key)) {
          return {
            configurable: true,
            enumerable: true,
            writable: true,
            value: proxyHandler.get(target, key, proxyGlobalThis),
          };
        }
        return undefined;
      } catch (e) {
        _error("Error getOwnPropertyDescriptor", key, e);
        return {
          configurable: true,
          enumerable: true,
          writable: true,
          value: undefined,
        };
      }
    },

    ownKeys() {
      return [
        ...new Set([
          ...Reflect.ownKeys(oldGlobalThis),
          ...Reflect.ownKeys(oldWindow),
          ...Reflect.ownKeys(__globalsStorage),
        ]),
      ];
    },

    defineProperty(target, key, descriptor) {
      try {
        // Normalize descriptor to avoid mixed accessor & data attributes
        const hasAccessor = "get" in descriptor || "set" in descriptor;

        if (hasAccessor) {
          // Build a clean descriptor without value/writable when accessors present
          const normalized = {
            configurable:
              "configurable" in descriptor ? descriptor.configurable : true,
            enumerable:
              "enumerable" in descriptor ? descriptor.enumerable : false,
          };
          if ("get" in descriptor) normalized.get = descriptor.get;
          if ("set" in descriptor) normalized.set = descriptor.set;

          // Store accessor references for inspection but avoid breaking invariants
          set(key, {
            get: descriptor.get,
            set: descriptor.set,
          });

          Object.defineProperty(__globalsStorage, key, normalized);
          return true;
        }

        // Data descriptor path
        set(key, descriptor.value);
        Object.defineProperty(__globalsStorage, key, {
          ...descriptor,
          configurable: true,
        });
        return true;
      } catch (e) {
        _error("Error defineProperty", key, descriptor, e);
        return false;
      }
    },
  };

  // Create proxies once proxyHandler is defined
  // Use an invariant-free target instead of proxying Window directly. This
  // keeps converted globals inside the extension context and avoids mutating
  // the userscript manager's shared isolated world.
  const proxyGlobalThis = new Proxy(
    Object.create(Object.getPrototypeOf(oldWindow) || null),
    proxyHandler,
  );
  const proxyWindow = proxyGlobalThis;
  const proxyGlobal = proxyGlobalThis;
  const proxySelf = proxyGlobalThis;

  // Preserve native idle scheduling where the browser provides it. Older
  // engines (including the Playwright WebKit build used in local coverage)
  // need an extension-global fallback for converted sources that assume the
  // API exists. The fallback is intentionally approximate: it provides the
  // callback contract and cancellation without claiming a real idle period.
  const hasNativeIdleCallbackPair =
    typeof oldWindow.requestIdleCallback === "function" &&
    typeof oldWindow.cancelIdleCallback === "function";
  const extensionRequestIdleCallback = hasNativeIdleCallbackPair
    ? oldWindow.requestIdleCallback.bind(oldWindow)
    : (callback, options = {}) => {
        if (typeof callback !== "function") {
          throw new TypeError("requestIdleCallback requires a callback");
        }
        const scheduledAt = Date.now();
        const requestedTimeout = Number(options?.timeout);
        const timeout = Number.isFinite(requestedTimeout)
          ? Math.max(0, requestedTimeout)
          : null;
        return setTimeout(
          () => {
            const callbackStartedAt = Date.now();
            callback({
              didTimeout:
                timeout !== null && callbackStartedAt - scheduledAt >= timeout,
              timeRemaining() {
                return Math.max(0, 50 - (Date.now() - callbackStartedAt));
              },
            });
          },
          timeout === 0 ? 0 : 1,
        );
      };
  const extensionCancelIdleCallback = hasNativeIdleCallbackPair
    ? oldWindow.cancelIdleCallback.bind(oldWindow)
    : (callbackId) => clearTimeout(callbackId);

  let proxyTop = oldWindow.top;
  let proxyParent = oldWindow.parent;
  let proxyFrames = oldWindow.frames;
  try {
    if (proxyTop === oldWindow) proxyTop = proxyGlobalThis;
    if (proxyParent === oldWindow) proxyParent = proxyGlobalThis;
    if (proxyFrames === oldWindow) proxyFrames = proxyGlobalThis;
  } catch {
    // Cross-origin WindowProxy values remain opaque native references.
  }

  // Seed storage with core globals so lookups succeed inside `with` blocks
  Object.assign(__globalsStorage, {
    chrome,
    browser,
    window: proxyWindow,
    globalThis: proxyGlobalThis,
    global: proxyGlobal,
    self: proxySelf,
    // DOM platform objects rely on native identity and internal receiver slots.
    // Proxying Document breaks brand checks such as
    // MutationObserver.observe(document) and setters such as
    // document.adoptedStyleSheets. Keep extension globals isolated in the
    // proxy while exposing the manager realm's native Document unchanged.
    document: oldWindow.document,
    top: proxyTop,
    parent: proxyParent,
    frames: proxyFrames,
    fetch: _fetch,
    requestIdleCallback: extensionRequestIdleCallback,
    cancelIdleCallback: extensionCancelIdleCallback,
  });

  const __globals = {
    chrome,
    browser,
    window: proxyWindow,
    globalThis: proxyGlobalThis,
    global: proxyGlobal,
    self: proxySelf,
    __globals: __globalsStorage,
  };

  __globals.contextId = contextId;
  __globals.contextType = contextType;
  __globals.module = undefined;
  __globals.amd = undefined;
  __globals.define = undefined;
  __globals.importScripts = (...args) => {
    throw _unsupportedApiError(`importScripts(${args.length} argument(s))`);
  };

  return __globals;
}
