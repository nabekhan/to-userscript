// Other globals currently defined at this spot: SCRIPT_NAME, _log, _warn, _error
const INJECTED_MANIFEST = {{INJECTED_MANIFEST}};
const OPTIONS_PAGE_PATH = {{OPTIONS_PAGE_PATH}};
const POPUP_PAGE_PATH = {{POPUP_PAGE_PATH}};
const EXTENSION_ICON = {{EXTENSION_ICON}};
const extensionCssData = {{EXTENSION_CSS_DATA}};

const LOCALE_KEYS = {{LOCALE}};
const USED_LOCALE = {{USED_LOCALE}};
const CURRENT_LOCATION = window.location.href;

const convertMatchPatternToRegExp = {{CONVERT_MATCH_PATTERN_TO_REGEXP_FUNCTION}};
const convertMatchPatternToRegExpString = {{CONVERT_MATCH_PATTERN_FUNCTION_STRING}};
const ALL_PERMISSIONS = [
  ...(INJECTED_MANIFEST.permissions || []),
  ...(INJECTED_MANIFEST.optional_permissions || []),
  ...(INJECTED_MANIFEST.host_permissions || []),
  ...(INJECTED_MANIFEST.content_scripts
    ?.map((cs) => cs.matches || [])
    ?.flat() || []),
];

const isOrigin = (perm) => {
  if (
    perm.startsWith("*://") ||
    perm.startsWith("http://") ||
    perm.startsWith("https://")
  ) {
    return true;
  }
  return false;
};
const ORIGIN_PERMISSIONS = ALL_PERMISSIONS.filter(isOrigin);
const EXTENSION_PERMISSIONS = ALL_PERMISSIONS.filter((perm) => !isOrigin(perm));

function _testBlobCSP() {
  try {
    const code = `console.log("Blob CSP test");`;
    const blob = new Blob([code], { type: "application/javascript" });
    const blobUrl = URL.createObjectURL(blob);

    const script = document.createElement("script");
    script.src = blobUrl;

    let blocked = false;
    script.onerror = () => {
      blocked = true;
    };

    document.head.appendChild(script);

    return new Promise((resolve) => {
      setTimeout(() => {
        resolve(!blocked);
        document.head.removeChild(script);
        URL.revokeObjectURL(blobUrl);
      }, 100);
    });
  } catch (e) {
    return Promise.resolve(false);
  }
}

let CAN_USE_BLOB_CSP = false;

const waitForDOMEnd = () => {
  if (document.readyState === "loading") {
    return new Promise((resolve) =>
      document.addEventListener("DOMContentLoaded", resolve, { once: true })
    );
  }
  return Promise.resolve();
};

waitForDOMEnd().then(() => {
  _testBlobCSP().then((result) => {
    CAN_USE_BLOB_CSP = result;
  });
});

function _base64ToBlob(base64, mimeType = "application/octet-stream") {
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: mimeType });
}

function _getMimeTypeFromPath(p) {
  const ext = (p.split(".").pop() || "").toLowerCase();
  const map = {
    html: "text/html",
    htm: "text/html",
    js: "text/javascript",
    mjs: "text/javascript",
    css: "text/css",
    json: "application/json",
    png: "image/png",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    gif: "image/gif",
    svg: "image/svg+xml",
    webp: "image/webp",
    ico: "image/x-icon",
    woff: "font/woff",
    woff2: "font/woff2",
    ttf: "font/ttf",
    otf: "font/otf",
    eot: "application/vnd.ms-fontobject",
  };
  return map[ext] || "application/octet-stream";
}

function _isTextAsset(ext) {
  return [
    "html",
    "htm",
    "js",
    "mjs",
    "css",
    "json",
    "svg",
    "txt",
    "xml",
  ].includes(ext);
}

function _textAssetToBase64(value) {
  const bytes = new TextEncoder().encode(String(value));
  const chunks = [];
  const chunkSize = 32 * 1024;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    chunks.push(
      String.fromCharCode(
        ...bytes.subarray(offset, Math.min(bytes.length, offset + chunkSize)),
      ),
    );
  }
  return btoa(chunks.join(""));
}

function _createAssetUrl(path = "") {
  if (path.startsWith("/")) path = path.slice(1);
  const assetData = EXTENSION_ASSETS_MAP[path];
  if (typeof assetData === "undefined") {
    _warn("[runtime.getURL] Asset not found for", path);
    return path;
  }

  const mime = _getMimeTypeFromPath(path);
  const ext = (path.split(".").pop() || "").toLowerCase();

  if (CAN_USE_BLOB_CSP) {
    let blob;
    if (_isTextAsset(ext)) {
      blob = new Blob([assetData], { type: mime });
    } else {
      blob = _base64ToBlob(assetData, mime);
    }

    return URL.createObjectURL(blob);
  } else {
    if (_isTextAsset(ext)) {
      return `data:${mime};base64,${_textAssetToBase64(assetData)}`;
    } else {
      return `data:${mime};base64,${assetData}`;
    }
  }
}

function _matchGlobPattern(pattern, path) {
  if (!pattern || !path) return false;

  pattern = pattern.replace(/\\/g, "/");
  path = path.replace(/\\/g, "/");

  if (pattern === path) return true;

  let regexPattern = pattern
    .replace(/[.+?^${}()|[\]\\]/g, "\\$&") // Escape regex chars
    .replace(/\*\*/g, "__DOUBLESTAR__") // Temporarily replace **
    .replace(/\*/g, "[^/]*") // * matches any chars except /
    .replace(/__DOUBLESTAR__/g, ".*"); // ** matches any chars including /

  regexPattern = "^" + regexPattern + "$";

  try {
    const regex = new RegExp(regexPattern);
    return regex.test(path);
  } catch (e) {
    _error(`Invalid glob pattern: ${pattern}`, e);
    return false;
  }
}

function _isWebAccessibleResource(resourcePath, webAccessibleResources) {
  if (
    !Array.isArray(webAccessibleResources) ||
    webAccessibleResources.length === 0
  ) {
    return false;
  }

  // Normalize the resource path
  const normalizedPath = resourcePath.replace(/\\/g, "/").replace(/^\/+/, "");

  for (const webAccessibleResource of webAccessibleResources) {
    let patterns = [];

    // Handle both manifest v2 and v3 formats
    if (typeof webAccessibleResource === "string") {
      // Manifest v2 format: array of strings
      patterns = [webAccessibleResource];
    } else if (
      webAccessibleResource &&
      Array.isArray(webAccessibleResource.resources)
    ) {
      // Manifest v3 format: objects with resources array
      patterns = webAccessibleResource.resources;
    }

    // Check if the path matches any pattern
    for (const pattern of patterns) {
      if (_matchGlobPattern(pattern, normalizedPath)) {
        return true;
      }
    }
  }

  return false;
}

// This function contains all the CSS injection and JS execution,
// ordered by run_at timing internally using await.
{{COMBINED_EXECUTION_LOGIC}}

// --- Sandboxed popup/options UI
const TO_USERSCRIPT_OPEN_MODALS = new Map();
const TO_USERSCRIPT_MODAL_STYLES = [
  ":host { all: initial; position: fixed; inset: 0; z-index: 2147483646; }",
  ".backdrop { box-sizing: border-box; position: fixed; inset: 0; display: flex;",
  "  align-items: center; justify-content: center; padding: 20px;",
  "  background: rgba(0, 0, 0, .18); backdrop-filter: blur(3px);",
  "  color: #202124; font: 14px -apple-system, BlinkMacSystemFont, sans-serif; }",
  ".modal { box-sizing: border-box; display: flex; flex-direction: column;",
  "  width: min(1200px, calc(100vw - 40px)); height: min(800px, calc(100vh - 40px));",
  "  overflow: hidden; border: 1px solid rgba(0, 0, 0, .45); border-radius: 12px;",
  "  background: #fff; box-shadow: 0 20px 60px rgba(0, 0, 0, .28); }",
  ".modal.popup { width: min(420px, calc(100vw - 32px));",
  "  height: min(620px, calc(100vh - 32px)); }",
  ".header { box-sizing: border-box; display: flex; align-items: center;",
  "  min-height: 46px; padding: 7px 8px 7px 14px; gap: 9px;",
  "  border-bottom: 1px solid #d8dadd; background: #f7f8f9; }",
  ".icon { width: 20px; height: 20px; object-fit: contain; }",
  ".title { min-width: 0; flex: 1; overflow: hidden; text-overflow: ellipsis;",
  "  white-space: nowrap; font-weight: 600; }",
  ".close { box-sizing: border-box; width: 32px; height: 32px; border: 0;",
  "  border-radius: 8px; color: #303134; background: transparent;",
  "  font: 24px/1 sans-serif; cursor: pointer; }",
  ".close:hover { background: rgba(0, 0, 0, .08); }",
  ".close:focus-visible { outline: 2px solid #0b57d0; outline-offset: 1px; }",
  ".status { box-sizing: border-box; padding: 10px 14px; border-bottom: 1px solid #e0b4b4;",
  "  color: #7a1f1f; background: #fff4f4; font: 13px/1.4 -apple-system, BlinkMacSystemFont, sans-serif; }",
  "iframe { box-sizing: border-box; min-height: 0; flex: 1; width: 100%;",
  "  border: 0; background: #fff; }",
].join("\n");

function _isToUserscriptTopFrame() {
  try {
    return window.top === window;
  } catch (error) {
    // Accessing window.top can fail in a cross-origin child frame.
    return false;
  }
}

function _getToUserscriptPageBus() {
  return TO_USERSCRIPT_EVENT_BUSES.get(
    String(INJECTED_MANIFEST._id) + ":page",
  );
}

function _createToUserscriptBridgeHandshakeToken() {
  if (
    typeof crypto === "undefined" ||
    typeof crypto.getRandomValues !== "function"
  ) {
    throw new Error("Secure randomness is required for embedded extension pages");
  }
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join(
    "",
  );
}

function _unregisterModalBridge(record) {
  if (!record) return;
  clearTimeout(record.readyTimer);
  if (record.bridgeLoadHandler) {
    record.iframe.removeEventListener("load", record.bridgeLoadHandler);
  }
  if (record.bridgePort) {
    if (record.bridgeHandshakeListener) {
      record.bridgePort.removeEventListener(
        "message",
        record.bridgeHandshakeListener,
      );
    }
    if (record.bridgeUiListener) {
      record.bridgePort.removeEventListener("message", record.bridgeUiListener);
    }
    _unregisterToUserscriptAbstractionPort(record.bridgePort);
    _getToUserscriptPageBus()?.removeTrustedPort(record.bridgePort);
    record.bridgePort.close();
  }
  record.bridgePeerPort?.close();
  record.bridgePort = null;
  record.bridgePeerPort = null;
  record.bridgeHandshakeListener = null;
  record.bridgeUiListener = null;
  record.bridgeLoadHandler = null;
  record.sourceWindow = null;
}

function _closeToUserscriptModal(type) {
  const record = TO_USERSCRIPT_OPEN_MODALS.get(type);
  if (!record) return Promise.resolve();

  TO_USERSCRIPT_OPEN_MODALS.delete(type);
  _unregisterModalBridge(record);
  try {
    record.iframe.srcdoc = "";
  } catch (error) {
    _warn("Unable to clear embedded extension page:", error);
  }
  record.host.remove();
  return Promise.resolve();
}

function closeOptionsModal() {
  return _closeToUserscriptModal("options");
}

function closePopupModal() {
  return _closeToUserscriptModal("popup");
}

async function openPopupPage() {
  if (!POPUP_PAGE_PATH || typeof EXTENSION_ASSETS_MAP === "undefined") {
    _warn("No popup page is available.");
    return;
  }
  return openModal({
    type: "popup",
    pagePath: POPUP_PAGE_PATH,
    defaultTitle: "Extension Popup",
  });
}

async function openOptionsPage() {
  if (!OPTIONS_PAGE_PATH || typeof EXTENSION_ASSETS_MAP === "undefined") {
    _warn("No options page is available.");
    return;
  }
  return openModal({
    type: "options",
    pagePath: OPTIONS_PAGE_PATH,
    defaultTitle: "Extension Options",
  });
}

function _createToUserscriptModalChrome(shadow, config) {
  const backdrop = document.createElement("div");
  backdrop.className = "backdrop";

  const modal = document.createElement("section");
  modal.className = "modal " + config.type;
  modal.setAttribute("role", "dialog");
  modal.setAttribute("aria-modal", "true");

  const header = document.createElement("header");
  header.className = "header";

  if (EXTENSION_ICON) {
    const icon = document.createElement("img");
    icon.className = "icon";
    icon.alt = "";
    icon.src = EXTENSION_ICON;
    header.appendChild(icon);
  }

  const title = document.createElement("div");
  title.className = "title";
  title.textContent = INJECTED_MANIFEST.name || config.defaultTitle;
  header.appendChild(title);

  const closeButton = document.createElement("button");
  closeButton.className = "close";
  closeButton.type = "button";
  closeButton.textContent = "×";
  closeButton.setAttribute("aria-label", "Close " + config.defaultTitle);
  closeButton.addEventListener("click", () =>
    _closeToUserscriptModal(config.type),
  );
  header.appendChild(closeButton);

  const iframe = document.createElement("iframe");
  iframe.title = config.defaultTitle;
  iframe.referrerPolicy = "no-referrer";
  iframe.setAttribute(
    "sandbox",
    "allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox allow-downloads",
  );

  const status = document.createElement("div");
  status.className = "status";
  status.hidden = true;
  status.setAttribute("role", "status");

  backdrop.addEventListener("click", (event) => {
    if (event.target === backdrop) _closeToUserscriptModal(config.type);
  });
  modal.addEventListener("click", (event) => event.stopPropagation());

  modal.append(header, status, iframe);
  backdrop.appendChild(modal);
  shadow.appendChild(backdrop);
  return { iframe, closeButton, status };
}

function _handleToUserscriptUiPortMessage(record, event) {
  if (TO_USERSCRIPT_OPEN_MODALS.get(record.type) !== record) return;
  const message = event.data;
  if (
    !message ||
    message.__toUserscriptUi !== true ||
    message.channelToken !== TO_USERSCRIPT_CHANNEL_TOKEN
  ) {
    return;
  }

  if (message.action === "open-options") openOptionsPage();
  if (message.action === "open-popup") openPopupPage();
  if (message.action === "close") _closeToUserscriptModal(record.type);
  if (message.action === "ready") {
    record.ready = true;
    clearTimeout(record.readyTimer);
    record.status.hidden = true;
    record.host.setAttribute("data-to-userscript-ui-state", "ready");
  }
}

function _authenticateToUserscriptModalBridge(record, event) {
  const message = event.data;
  if (
    record.bridgeAuthenticated ||
    TO_USERSCRIPT_OPEN_MODALS.get(record.type) !== record ||
    !message ||
    message.__toUserscriptBridgeReady !== true ||
    message.channelToken !== TO_USERSCRIPT_CHANNEL_TOKEN
  ) {
    return;
  }

  record.bridgeAuthenticated = true;
  record.bridgePort.removeEventListener(
    "message",
    record.bridgeHandshakeListener,
  );
  record.bridgeHandshakeListener = null;

  _registerToUserscriptAbstractionPort(
    record.bridgePort,
    TO_USERSCRIPT_CHANNEL_TOKEN,
  );
  _getToUserscriptPageBus()?.addTrustedPort(record.bridgePort);
  record.bridgeUiListener = (portEvent) =>
    _handleToUserscriptUiPortMessage(record, portEvent);
  record.bridgePort.addEventListener("message", record.bridgeUiListener);
}

async function openModal(config) {
  if (!_isToUserscriptTopFrame()) {
    _warn(config.defaultTitle + " is only available in the top-level page.");
    return;
  }

  const html = EXTENSION_ASSETS_MAP[config.pagePath];
  if (typeof html !== "string") {
    _warn(config.defaultTitle + " HTML was not found in the asset map.");
    return;
  }

  const otherType = config.type === "popup" ? "options" : "popup";
  await _closeToUserscriptModal(otherType);
  if (TO_USERSCRIPT_OPEN_MODALS.has(config.type)) return;

  const host = document.createElement("div");
  host.setAttribute("data-to-userscript-ui", "");
  const shadow = host.attachShadow({ mode: "closed" });
  const style = document.createElement("style");
  style.textContent = TO_USERSCRIPT_MODAL_STYLES;
  shadow.appendChild(style);

  const chrome = _createToUserscriptModalChrome(shadow, config);
  const record = {
    type: config.type,
    host,
    iframe: chrome.iframe,
    status: chrome.status,
    sourceWindow: null,
    bridgePort: null,
    bridgePeerPort: null,
    bridgeHandshakeListener: null,
    bridgeUiListener: null,
    bridgeLoadHandler: null,
    bridgeAuthenticated: false,
    bridgeTransferred: false,
    ready: false,
    readyTimer: null,
  };
  TO_USERSCRIPT_OPEN_MODALS.set(config.type, record);

  try {
    const bridgeHandshakeToken = _createToUserscriptBridgeHandshakeToken();
    const bridgeChannel = new MessageChannel();
    record.bridgePort = bridgeChannel.port1;
    record.bridgePeerPort = bridgeChannel.port2;
    record.bridgeHandshakeListener = (event) =>
      _authenticateToUserscriptModalBridge(record, event);
    record.bridgePort.addEventListener(
      "message",
      record.bridgeHandshakeListener,
    );
    record.bridgePort.start?.();

    const polyfillString = generateCompletePolyfillForIframe(
      TO_USERSCRIPT_CHANNEL_TOKEN,
      bridgeHandshakeToken,
    );
    const parsed = new DOMParser().parseFromString(html, "text/html");
    if (!parsed.head) {
      parsed.documentElement.prepend(parsed.createElement("head"));
    }
    const script = parsed.createElement("script");
    script.textContent = polyfillString;
    parsed.head.insertBefore(script, parsed.head.firstChild);
    chrome.iframe.srcdoc = "<!doctype html>\n" + parsed.documentElement.outerHTML;
    record.bridgeLoadHandler = () => {
      if (
        record.bridgeTransferred ||
        TO_USERSCRIPT_OPEN_MODALS.get(config.type) !== record
      ) {
        return;
      }
      const peerPort = record.bridgePeerPort;
      if (!peerPort || !record.sourceWindow) return;
      try {
        record.sourceWindow.postMessage(
          {
            __toUserscriptBridgeInit: true,
            handshakeToken: bridgeHandshakeToken,
          },
          "*",
          [peerPort],
        );
        record.bridgeTransferred = true;
        record.bridgePeerPort = null;
      } catch (error) {
        _error("Failed to initialize the embedded extension-page bridge:", error);
      }
    };
    chrome.iframe.addEventListener("load", record.bridgeLoadHandler, {
      once: true,
    });

    (document.documentElement || document.body).appendChild(host);
    record.sourceWindow = chrome.iframe.contentWindow;
    if (!record.sourceWindow) {
      throw new Error("Could not create the sandboxed extension page");
    }

    record.readyTimer = setTimeout(() => {
      if (record.ready || !TO_USERSCRIPT_OPEN_MODALS.has(config.type)) return;
      record.status.hidden = false;
      record.status.textContent =
        "This extension page was blocked or could not start. The current site's Content Security Policy may prevent embedded extension pages.";
      record.host.setAttribute("data-to-userscript-ui-state", "blocked");
    }, 1000);
  } catch (error) {
    _unregisterModalBridge(record);
    TO_USERSCRIPT_OPEN_MODALS.delete(config.type);
    host.remove();
    throw error;
  }

  queueMicrotask(() => chrome.closeButton.focus());
}
function generateCompletePolyfillForIframe(channelToken, bridgeHandshakeToken) {
  const polyfillString = {{UNIFIED_POLYFILL_FOR_IFRAME}};

  const serializeForInlineScript = (value) =>
    JSON.stringify(value)
      .replace(/</g, "\\u003c")
      .replace(/\u2028/g, "\\u2028")
      .replace(/\u2029/g, "\\u2029");

  const values = {
    LOCALE_KEYS,
    INJECTED_MANIFEST,
    USED_LOCALE,
    EXTENSION_ICON,
    CURRENT_LOCATION,
    OPTIONS_PAGE_PATH,
    POPUP_PAGE_PATH,
    CAN_USE_BLOB_CSP: false,
    ALL_PERMISSIONS,
    ORIGIN_PERMISSIONS,
    EXTENSION_PERMISSIONS,
    SCRIPT_NAME,
    _base64ToBlob,
    _getMimeTypeFromPath,
    _isTextAsset,
    _createAssetUrl,
    _matchGlobPattern,
    _isWebAccessibleResource,
    _log,
    _warn,
    _error,
  };

  const declarations = Object.entries(values)
    .map(([name, value]) => {
      const source =
        typeof value === "function"
          ? value.toString()
          : serializeForInlineScript(value);
      return "const " + name + " = " + source + ";";
    })
    .join("\n");

  const assetsSource = serializeForInlineScript(EXTENSION_ASSETS_MAP);
  const completePolyfill = polyfillString.replaceAll(
    "{{EXTENSION_ASSETS_MAP}}",
    () => assetsSource,
  );

  return [
    "const TO_USERSCRIPT_CHANNEL_TOKEN = " +
      serializeForInlineScript(channelToken) +
      ";",
    "const TO_USERSCRIPT_BRIDGE_HANDSHAKE_TOKEN = " +
      serializeForInlineScript(bridgeHandshakeToken) +
      ";",
    declarations,
    completePolyfill,
    "const polyfillCtx = buildPolyfill({ isOtherPage: true });",
    "window.chrome = polyfillCtx.chrome;",
    "window.browser = polyfillCtx.browser;",
    "window.fetch = polyfillCtx.globalThis.fetch;",
    "_getToUserscriptIframeBridge().postMessage({ __toUserscriptUi: true, channelToken: TO_USERSCRIPT_CHANNEL_TOKEN, action: 'ready' });",
  ].join("\n");
}
async function main() {
  _log(`Initializing...`, performance.now());

  if (typeof _initStorage === "function") {
    try {
      await _initStorage();
      _log(`Storage initialized.`);
    } catch (e) {
      _error("Error during storage initialization:", e);
    }
  }

  _log(`Starting content scripts...`);

  const currentUrl = window.location.href;
  _log(`Checking URL: ${currentUrl}`);

  const isTopFrame = _isToUserscriptTopFrame();

  const matchingRegistrations = selectContentScriptRegistrations(
    currentUrl,
    isTopFrame,
  );

  if (isTopFrame && typeof START_BACKGROUND_SCRIPT === "function") {
    try {
      await START_BACKGROUND_SCRIPT();
    } catch (error) {
      _error("Pseudo-background startup failed:", error);
    }
  }

  if (matchingRegistrations.length > 0) {
    let polyfillContext;
    try {
      polyfillContext = buildPolyfill({ isBackground: false });
    } catch (e) {
      _error(`Failed to build polyfill:`, e);
      throw e;
    }

    _log(
      `Polyfill built. Executing ${matchingRegistrations.length} content-script registration(s)...`,
    );
    await executeAllScripts.call(
      polyfillContext.globalThis,
      polyfillContext,
      extensionCssData,
      matchingRegistrations,
    );
  } else {
    _log(
      `No matching content script patterns for this URL. No scripts will be executed.`
    );
  }

  if (isTopFrame && OPTIONS_PAGE_PATH) {
    if (typeof _registerMenuCommand === "function") {
      try {
        _registerMenuCommand("Open Options", openOptionsPage);
        _log(`Options menu command registered.`);
      } catch (e) {
        _error("Failed to register menu command", e);
      }
    }
  }

  if (isTopFrame && POPUP_PAGE_PATH) {
    if (typeof _registerMenuCommand === "function") {
      try {
        _registerMenuCommand("Open Popup", openPopupPage);
        _log(`Popup menu command registered.`);
      } catch (e) {
        _error("Failed to register popup menu command", e);
      }
    }
  }

  _log(`Initialization sequence complete.`);
}

main().then(
  () => {
    clearTimeout(TO_USERSCRIPT_STARTUP_WATCHDOG);
    TO_USERSCRIPT_STARTUP_STATE.state = "complete";
  },
  (error) => {
    clearTimeout(TO_USERSCRIPT_STARTUP_WATCHDOG);
    TO_USERSCRIPT_STARTUP_STATE.state = "failed";
    _error(`Error during script initialization:`, error);
  },
);
