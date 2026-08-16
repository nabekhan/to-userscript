const vm = require("vm");
const { MessageChannel } = require("node:worker_threads");
const {
  generateBuildPolyfillString,
} = require("../../src/buildPolyfillString");

function createSandbox() {
  const messageListeners = [];
  class FakeWindow {}
  const document = {
    querySelectorAll: () => [],
  };
  let adoptedStyleSheets = [];
  Object.defineProperty(document, "adoptedStyleSheets", {
    configurable: true,
    get() {
      if (this !== document) throw new TypeError("Illegal invocation");
      return adoptedStyleSheets;
    },
    set(value) {
      if (this !== document) throw new TypeError("Illegal invocation");
      adoptedStyleSheets = value;
    },
  });
  const window = {
    document,
    parent: null,
    addEventListener(type, listener) {
      if (type === "message") messageListeners.push(listener);
    },
    removeEventListener(type, listener) {
      if (type !== "message") return;
      const index = messageListeners.indexOf(listener);
      if (index >= 0) messageListeners.splice(index, 1);
    },
    dispatchMessage(data, source, origin = "https://hostile.test") {
      for (const listener of [...messageListeners]) {
        listener({ data, source, origin });
      }
    },
    postMessage() {},
    onload: null,
  };
  Object.setPrototypeOf(window, FakeWindow.prototype);
  window.parent = window;
  window.top = window;
  window.frames = window;
  window.window = window;
  window.self = window;
  document.defaultView = window;

  class FakeMutationObserver {
    observe(target) {
      if (target !== document) {
        throw new TypeError("MutationObserver target is not a native Node");
      }
    }

    disconnect() {}
  }

  return {
    Window: FakeWindow,
    window,
    self: window,
    document,
    MutationObserver: FakeMutationObserver,
    location: { origin: "https://example.test", href: "https://example.test/" },
    GM: {
      setValue: async () => {},
      getValue: async () => undefined,
      listValues: async () => [],
      deleteValue: async () => {},
      xmlHttpRequest: () => ({ abort() {} }),
      openInTab: async () => ({}),
    },
    Headers,
    Blob,
    URL,
    TextEncoder,
    TextDecoder,
    DOMException,
    ArrayBuffer,
    Uint8Array,
    setTimeout,
    clearTimeout,
    console,
    _log() {},
    _warn() {},
    _error() {},
    SCRIPT_NAME: "Fixture",
    TO_USERSCRIPT_CHANNEL_TOKEN: "a".repeat(64),
    INJECTED_MANIFEST: { name: "Fixture", version: "1", _id: "fixture" },
    EXTENSION_PERMISSIONS: [],
    ORIGIN_PERMISSIONS: [],
    USED_LOCALE: "en",
    LOCALE_KEYS: {},
    CURRENT_LOCATION: "https://example.test/",
    EXTENSION_ASSETS_MAP: {},
    CAN_USE_BLOB_CSP: false,
    _createAssetUrl: (value) => value,
    openOptionsPage() {},
  };
}

describe("generated polyfill global isolation", () => {
  it("provides extension globals without writing chrome or fetch onto the real window", async () => {
    const code = await generateBuildPolyfillString(
      "userscript",
      {},
      { _id: "fixture" },
    );
    const sandbox = createSandbox();
    vm.createContext(sandbox);
    vm.runInContext(
      `${code}\nglobalThis.__builtContext = buildPolyfill();`,
      sandbox,
    );

    expect(sandbox.window.chrome).toBeUndefined();
    expect(sandbox.window.fetch).toBeUndefined();
    expect(sandbox.window.buildPolyfill).toBeUndefined();
    expect(sandbox.__builtContext.window).toBe(
      sandbox.__builtContext.globalThis,
    );
    expect(sandbox.__builtContext.self).toBe(sandbox.__builtContext.globalThis);
    expect(typeof sandbox.__builtContext.globalThis.fetch).toBe("function");
    expect(sandbox.__builtContext.globalThis.chrome).toBe(
      sandbox.__builtContext.chrome,
    );
  });

  it("keeps extension-defined globals in the proxy context", async () => {
    const code = await generateBuildPolyfillString(
      "userscript",
      {},
      { _id: "fixture" },
    );
    const sandbox = createSandbox();
    vm.createContext(sandbox);
    vm.runInContext(
      `${code}\nconst ctx = buildPolyfill(); ctx.globalThis.extensionOnly = 42; globalThis.__builtContext = ctx;`,
      sandbox,
    );

    expect(sandbox.__builtContext.globalThis.extensionOnly).toBe(42);
    expect(sandbox.window.extensionOnly).toBeUndefined();
    expect(Reflect.ownKeys(sandbox.__builtContext.globalThis)).toContain(
      "extensionOnly",
    );
    expect(delete sandbox.__builtContext.globalThis.extensionOnly).toBe(true);
    expect(sandbox.__builtContext.globalThis.extensionOnly).toBeUndefined();
  });

  it("preserves common Window identity and feature-detection semantics", async () => {
    const code = await generateBuildPolyfillString(
      "userscript",
      {},
      { _id: "fixture" },
    );
    const sandbox = createSandbox();
    vm.createContext(sandbox);
    vm.runInContext(
      `${code}\nglobalThis.__builtContext = buildPolyfill();`,
      sandbox,
    );
    const extensionGlobal = sandbox.__builtContext.globalThis;
    const handler = () => {};

    expect(extensionGlobal.window).toBe(extensionGlobal);
    expect(extensionGlobal.top).toBe(extensionGlobal);
    expect(extensionGlobal.parent).toBe(extensionGlobal);
    expect(extensionGlobal.frames).toBe(extensionGlobal);
    expect(extensionGlobal.document).toBe(sandbox.document);
    expect(extensionGlobal.document.defaultView).toBe(sandbox.window);
    expect(extensionGlobal.document.defaultView).not.toBe(extensionGlobal);
    expect(extensionGlobal instanceof sandbox.Window).toBe(true);
    expect("URL" in extensionGlobal).toBe(true);
    expect("definitelyMissingFeature" in extensionGlobal).toBe(false);

    extensionGlobal.onload = handler;
    expect(sandbox.window.onload).toBe(handler);
    expect(Reflect.ownKeys(extensionGlobal)).toContain("URL");
  });

  it("preserves native Document identity for Node brand and property receiver checks", async () => {
    const code = await generateBuildPolyfillString(
      "userscript",
      {},
      { _id: "fixture" },
    );
    const sandbox = createSandbox();
    vm.createContext(sandbox);
    vm.runInContext(
      `${code}\nglobalThis.__builtContext = buildPolyfill();`,
      sandbox,
    );

    const extensionGlobal = sandbox.__builtContext.globalThis;
    const observer = new extensionGlobal.MutationObserver(() => {});
    expect(() => observer.observe(extensionGlobal.document)).not.toThrow();

    const sheet = { name: "fixture-sheet" };
    expect(() => {
      extensionGlobal.document.adoptedStyleSheets = [sheet];
    }).not.toThrow();
    expect(extensionGlobal.document.adoptedStyleSheets).toEqual([sheet]);

    extensionGlobal.documentOnly = "isolated";
    expect(sandbox.window.documentOnly).toBeUndefined();
  });

  it("provides an isolated cancellable idle-callback fallback with deadline data", async () => {
    const code = await generateBuildPolyfillString(
      "userscript",
      {},
      { _id: "fixture" },
    );
    const sandbox = createSandbox();
    vm.createContext(sandbox);
    vm.runInContext(
      `${code}\nglobalThis.__builtContext = buildPolyfill();`,
      sandbox,
    );

    const extensionGlobal = sandbox.__builtContext.globalThis;
    expect(sandbox.window.requestIdleCallback).toBeUndefined();
    expect(sandbox.window.cancelIdleCallback).toBeUndefined();

    const deadline = await new Promise((resolve) => {
      const callbackId = extensionGlobal.requestIdleCallback(resolve, {
        timeout: 0,
      });
      expect(callbackId).toBeDefined();
    });
    expect(deadline.didTimeout).toBe(true);
    expect(deadline.timeRemaining()).toBeGreaterThanOrEqual(0);
    expect(deadline.timeRemaining()).toBeLessThanOrEqual(50);

    let cancelledCallbackRan = false;
    const cancelledId = extensionGlobal.requestIdleCallback(() => {
      cancelledCallbackRan = true;
    });
    extensionGlobal.cancelIdleCallback(cancelledId);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(cancelledCallbackRan).toBe(false);
    expect(sandbox.window.requestIdleCallback).toBeUndefined();
  });

  it("preserves native idle-callback implementations and receivers", async () => {
    const code = await generateBuildPolyfillString(
      "userscript",
      {},
      { _id: "fixture" },
    );
    const sandbox = createSandbox();
    const callback = () => {};
    sandbox.window.requestIdleCallback = vi.fn(function (receivedCallback) {
      expect(this).toBe(sandbox.window);
      expect(receivedCallback).toBe(callback);
      return 73;
    });
    sandbox.window.cancelIdleCallback = vi.fn(function (callbackId) {
      expect(this).toBe(sandbox.window);
      expect(callbackId).toBe(73);
    });
    vm.createContext(sandbox);
    vm.runInContext(
      `${code}\nglobalThis.__builtContext = buildPolyfill();`,
      sandbox,
    );

    const extensionGlobal = sandbox.__builtContext.globalThis;
    expect(extensionGlobal.requestIdleCallback(callback)).toBe(73);
    extensionGlobal.cancelIdleCallback(73);
    expect(sandbox.window.requestIdleCallback).toHaveBeenCalledOnce();
    expect(sandbox.window.cancelIdleCallback).toHaveBeenCalledOnce();
  });

  it.each([
    ["request-only", true, false],
    ["cancel-only", false, true],
  ])(
    "uses one cancellable fallback pair when native idle support is %s",
    async (_label, hasRequest, hasCancel) => {
      const code = await generateBuildPolyfillString(
        "userscript",
        {},
        { _id: "fixture" },
      );
      const sandbox = createSandbox();
      if (hasRequest) {
        sandbox.window.requestIdleCallback = vi.fn((callback) =>
          setTimeout(callback, 0),
        );
      }
      if (hasCancel) {
        sandbox.window.cancelIdleCallback = vi.fn(() => {});
      }
      vm.createContext(sandbox);
      vm.runInContext(
        `${code}\nglobalThis.__builtContext = buildPolyfill();`,
        sandbox,
      );

      const extensionGlobal = sandbox.__builtContext.globalThis;
      let callbackRan = false;
      const callbackId = extensionGlobal.requestIdleCallback(() => {
        callbackRan = true;
      });
      extensionGlobal.cancelIdleCallback(callbackId);
      await new Promise((resolve) => setTimeout(resolve, 10));

      expect(callbackRan).toBe(false);
      if (hasRequest) {
        expect(sandbox.window.requestIdleCallback).not.toHaveBeenCalled();
      }
      if (hasCancel) {
        expect(sandbox.window.cancelIdleCallback).not.toHaveBeenCalled();
      }
    },
  );

  it("keeps native top and parent references in a child frame", async () => {
    const code = await generateBuildPolyfillString(
      "userscript",
      {},
      { _id: "fixture" },
    );
    const sandbox = createSandbox();
    const parentWindow = { postMessage() {} };
    sandbox.window.top = parentWindow;
    sandbox.window.parent = parentWindow;
    vm.createContext(sandbox);
    vm.runInContext(
      `${code}\nglobalThis.__builtContext = buildPolyfill();`,
      sandbox,
    );

    expect(sandbox.__builtContext.globalThis.top).toBe(parentWindow);
    expect(sandbox.__builtContext.globalThis.parent).toBe(parentWindow);
    expect(sandbox.__builtContext.globalThis.top).not.toBe(
      sandbox.__builtContext.globalThis,
    );
  });

  it("implements common i18n placeholder and missing-key behavior", async () => {
    const code = await generateBuildPolyfillString(
      "userscript",
      {},
      { _id: "fixture" },
    );
    const sandbox = createSandbox();
    sandbox.LOCALE_KEYS = {
      greeting: {
        message: "Hello $NAME$ — $$ $2",
        placeholders: { name: { content: "$1" } },
      },
    };
    vm.createContext(sandbox);
    vm.runInContext(
      `${code}\nglobalThis.__builtContext = buildPolyfill();`,
      sandbox,
    );

    expect(
      sandbox.__builtContext.chrome.i18n.getMessage("greeting", [
        "Ada",
        "ready",
      ]),
    ).toBe("Hello Ada — $ ready");
    expect(sandbox.__builtContext.chrome.i18n.getMessage("missing")).toBe("");
  });

  it("preserves constructor static methods and construction through the proxy", async () => {
    const code = await generateBuildPolyfillString(
      "userscript",
      {},
      { _id: "fixture" },
    );
    const sandbox = createSandbox();
    vm.createContext(sandbox);
    vm.runInContext(
      `${code}\nglobalThis.__builtContext = buildPolyfill();`,
      sandbox,
    );

    const extensionGlobal = sandbox.__builtContext.globalThis;
    expect(extensionGlobal.Object.keys({ answer: 42 })).toEqual(["answer"]);
    expect(extensionGlobal.Array.isArray([])).toBe(true);
    expect(new extensionGlobal.URL("https://example.test/path").hostname).toBe(
      "example.test",
    );
  });

  it("uses stable public runtime and current-tab IDs across contexts", async () => {
    const code = await generateBuildPolyfillString(
      "userscript",
      {},
      { _id: "fixture" },
    );
    const sandbox = createSandbox();
    vm.createContext(sandbox);
    vm.runInContext(
      `${code}\nglobalThis.__first = buildPolyfill(); globalThis.__second = buildPolyfill();`,
      sandbox,
    );

    expect(sandbox.__first.chrome.runtime.id).toBe("fixture");
    expect(sandbox.__second.chrome.runtime.id).toBe(
      sandbox.__first.chrome.runtime.id,
    );
    const [firstTab] = await sandbox.__first.chrome.tabs.query({
      active: true,
    });
    const [secondTab] = await sandbox.__second.chrome.tabs.query({
      active: true,
    });
    expect(firstTab.id).toBe(secondTab.id);
    expect(firstTab.url).toBe("https://example.test/");
  });

  it("routes the legacy extension messaging aliases through the local runtime", async () => {
    const code = await generateBuildPolyfillString(
      "userscript",
      {},
      { _id: "fixture" },
    );
    const sandbox = createSandbox();
    vm.createContext(sandbox);
    vm.runInContext(
      `${code}\n` +
        `globalThis.__background = buildPolyfill({ isBackground: true });\n` +
        `globalThis.__content = buildPolyfill();`,
      sandbox,
    );
    sandbox.__background.chrome.runtime.onMessage.addListener(
      (message, sender) => ({
        message,
        senderId: sender.id,
        tabId: sender.tab.id,
      }),
    );

    await expect(
      sandbox.__content.chrome.extension.sendMessage({ ready: true }),
    ).resolves.toEqual({
      message: { ready: true },
      senderId: "fixture",
      tabId: expect.any(Number),
    });
    expect(sandbox.__content.chrome.extension.onMessage).toBe(
      sandbox.__content.chrome.runtime.onMessage,
    );
  });

  it("fails unsupported namespaces explicitly instead of returning fake success", async () => {
    const code = await generateBuildPolyfillString(
      "userscript",
      {},
      { _id: "fixture" },
    );
    const sandbox = createSandbox();
    vm.createContext(sandbox);
    vm.runInContext(
      `${code}\nglobalThis.__builtContext = buildPolyfill();`,
      sandbox,
    );
    const { chrome } = sandbox.__builtContext;

    expect(() => chrome.alarms.create("sync", { delayInMinutes: 1 })).toThrow(
      /Unsupported WebExtension API.*chrome\.alarms\.create/,
    );
    expect(() =>
      chrome.permissions.contains({ permissions: ["tabs"] }),
    ).toThrow(/chrome\.permissions\.contains/);
    expect(() => chrome.windows.getAll()).toThrow(/chrome\.windows\.getAll/);
    expect(() => chrome.cookies.getAll({ domain: "example.test" })).toThrow(
      /chrome\.cookies\.getAll/,
    );
    expect(() => chrome.tabs.sendMessage(1, { ping: true })).toThrow(
      /chrome\.tabs\.sendMessage/,
    );
    expect(() => chrome.tabs.onUpdated.addListener(() => {})).toThrow(
      /chrome\.tabs\.onUpdated\.addListener/,
    );
    expect(() => chrome.storage.managed.get("policy")).toThrow(
      /chrome\.storage\.managed\.get/,
    );
    expect(() => sandbox.__builtContext.importScripts("extra.js")).toThrow(
      /Unsupported WebExtension API.*importScripts/,
    );
  });

  it("provides deterministic NotSupportedError stubs for browser-only APIs", async () => {
    const code = await generateBuildPolyfillString(
      "userscript",
      {},
      { _id: "fixture" },
    );
    const sandbox = createSandbox();
    vm.createContext(sandbox);
    vm.runInContext(
      `${code}\nglobalThis.__builtContext = buildPolyfill();`,
      sandbox,
    );
    const { chrome } = sandbox.__builtContext;
    const calls = [
      ["action.setBadgeText", () => chrome.action.setBadgeText({ text: "1" })],
      [
        "browserAction.onClicked.addListener",
        () => chrome.browserAction.onClicked.addListener(() => {}),
      ],
      ["pageAction.show", () => chrome.pageAction.show(1)],
      ["bookmarks.search", () => chrome.bookmarks.search("fixture")],
      ["commands.getAll", () => chrome.commands.getAll()],
      [
        "declarativeNetRequest.getDynamicRules",
        () => chrome.declarativeNetRequest.getDynamicRules(),
      ],
      [
        "devtools.panels.create",
        () =>
          chrome.devtools.panels.create("Fixture", "icon.png", "panel.html"),
      ],
      ["history.search", () => chrome.history.search({ text: "" })],
      [
        "identity.launchWebAuthFlow",
        () => chrome.identity.launchWebAuthFlow({ url: "https://auth.test" }),
      ],
      ["management.getAll", () => chrome.management.getAll()],
      [
        "omnibox.setDefaultSuggestion",
        () => chrome.omnibox.setDefaultSuggestion({ description: "Fixture" }),
      ],
      [
        "runtime.connectNative",
        () => chrome.runtime.connectNative("native.host"),
      ],
      [
        "scripting.executeScript",
        () => chrome.scripting.executeScript({ target: { tabId: 1 } }),
      ],
      ["sidePanel.open", () => chrome.sidePanel.open({ tabId: 1 })],
      ["topSites.get", () => chrome.topSites.get()],
      ["idle.queryState", () => chrome.idle.queryState(60)],
      ["sessions.getRecentlyClosed", () => chrome.sessions.getRecentlyClosed()],
      ["tabs.reload", () => chrome.tabs.reload(1)],
      [
        "webNavigation.getAllFrames",
        () => chrome.webNavigation.getAllFrames({ tabId: 1 }),
      ],
      [
        "webRequest.onBeforeRequest.addListener",
        () => chrome.webRequest.onBeforeRequest.addListener(() => {}),
      ],
      [
        "storage.local.getBytesInUse",
        () => chrome.storage.local.getBytesInUse(null),
      ],
      ["storage.session.get", () => chrome.storage.session.get(null)],
      ["storage.managed.clear", () => chrome.storage.managed.clear()],
    ];

    for (const [apiPath, call] of calls) {
      let error;
      try {
        call();
      } catch (caught) {
        error = caught;
      }
      expect(error, apiPath).toMatchObject({ name: "NotSupportedError" });
      expect(error.message, apiPath).toContain(`chrome.${apiPath}`);
    }
  });

  it("rejects download calls explicitly on the Quoid runtime", async () => {
    const code = await generateBuildPolyfillString(
      "userscript",
      {},
      { _id: "fixture" },
    );
    const sandbox = createSandbox();
    vm.createContext(sandbox);
    vm.runInContext(
      `${code}\nglobalThis.__builtContext = buildPolyfill();`,
      sandbox,
    );

    expect(() =>
      sandbox.__builtContext.chrome.downloads.download({
        url: "https://files.example/one.txt",
      }),
    ).toThrow(/Unsupported WebExtension API.*chrome\.downloads\.download/);
  });

  it("keeps context-menu bookkeeping out of the host page window", async () => {
    const code = await generateBuildPolyfillString(
      "userscript",
      {},
      { _id: "fixture" },
    );
    const sandbox = createSandbox();
    vm.createContext(sandbox);
    vm.runInContext(
      `${code}\nglobalThis.__builtContext = buildPolyfill();`,
      sandbox,
    );

    sandbox.__builtContext.chrome.contextMenus.onClicked.addListener(() => {});
    expect(sandbox.window._polyfillContextMenus).toBeUndefined();
    expect(sandbox.window._polyfillContextMenuListeners).toBeUndefined();
  });

  it("reports accurate storage changes once with the requested area name", async () => {
    const code = await generateBuildPolyfillString(
      "userscript",
      {},
      { _id: "fixture" },
    );
    const sandbox = createSandbox();
    const values = new Map([["unrelated-manager-key", "untouched"]]);
    sandbox.GM.setValue = async (key, value) => values.set(key, value);
    sandbox.GM.getValue = async (key) => values.get(key);
    sandbox.GM.listValues = async () => [...values.keys()];
    sandbox.GM.deleteValue = async (key) => values.delete(key);
    vm.createContext(sandbox);
    vm.runInContext(
      `${code}\nglobalThis.__builtContext = buildPolyfill();`,
      sandbox,
    );

    const events = [];
    const { storage } = sandbox.__builtContext.chrome;
    await storage.local.set({ same: 1 });
    expect(storage.onChanged.hasListeners()).toBe(false);
    storage.onChanged.addListener((changes, areaName) => {
      events.push({ changes, areaName });
    });
    expect(storage.onChanged.hasListeners()).toBe(true);

    await storage.local.set({ same: 1, added: { nested: true } });
    await storage.sync.set({ synced: 3 });
    await storage.local.remove(["missing", "added"]);

    expect(JSON.parse(JSON.stringify(events))).toEqual([
      {
        areaName: "local",
        changes: { added: { newValue: { nested: true } } },
      },
      {
        areaName: "sync",
        changes: { synced: { newValue: 3 } },
      },
      {
        areaName: "local",
        changes: {
          added: { oldValue: { nested: true } },
        },
      },
    ]);
  });

  it("shares storage change events between content and pseudo-background contexts", async () => {
    const code = await generateBuildPolyfillString(
      "userscript",
      {},
      { _id: "fixture" },
    );
    const sandbox = createSandbox();
    const values = new Map();
    sandbox.GM.setValue = async (key, value) => values.set(key, value);
    sandbox.GM.getValue = async (key) => values.get(key);
    sandbox.GM.listValues = async () => [...values.keys()];
    sandbox.GM.deleteValue = async (key) => values.delete(key);
    vm.createContext(sandbox);
    vm.runInContext(
      `${code}\nglobalThis.__background = buildPolyfill({ isBackground: true }); globalThis.__content = buildPolyfill();`,
      sandbox,
    );

    const events = [];
    sandbox.__background.chrome.storage.onChanged.addListener(
      (changes, areaName) => events.push({ changes, areaName }),
    );
    await sandbox.__content.chrome.storage.local.set({ shared: 7 });

    expect(JSON.parse(JSON.stringify(events))).toEqual([
      {
        areaName: "local",
        changes: { shared: { newValue: 7 } },
      },
    ]);
  });

  it("supports StorageArea.onChanged with area filtering across contexts", async () => {
    const code = await generateBuildPolyfillString(
      "userscript",
      {},
      { _id: "fixture" },
    );
    const sandbox = createSandbox();
    const values = new Map();
    sandbox.GM.setValue = async (key, value) => values.set(key, value);
    sandbox.GM.getValue = async (key) => values.get(key);
    sandbox.GM.listValues = async () => [...values.keys()];
    sandbox.GM.deleteValue = async (key) => values.delete(key);
    vm.createContext(sandbox);
    vm.runInContext(
      `${code}\nglobalThis.__background = buildPolyfill({ isBackground: true }); globalThis.__content = buildPolyfill();`,
      sandbox,
    );

    const localEvents = [];
    const syncEvents = [];
    const localListener = (changes) => localEvents.push(changes);
    sandbox.__background.chrome.storage.local.onChanged.addListener(
      localListener,
    );
    sandbox.__background.chrome.storage.sync.onChanged.addListener((changes) =>
      syncEvents.push(changes),
    );
    expect(
      sandbox.__background.chrome.storage.local.onChanged.hasListener(
        localListener,
      ),
    ).toBe(true);
    expect(sandbox.__background.chrome.storage.onChanged.hasListeners()).toBe(
      false,
    );

    const globalEvents = [];
    const globalListener = (changes, areaName) =>
      globalEvents.push({ changes, areaName });
    sandbox.__background.chrome.storage.onChanged.addListener(globalListener);
    expect(
      sandbox.__background.chrome.storage.onChanged.hasListener(globalListener),
    ).toBe(true);

    await sandbox.__content.chrome.storage.local.set({ localOnly: 1 });
    await sandbox.__content.chrome.storage.sync.set({ syncOnly: 2 });

    expect(JSON.parse(JSON.stringify(localEvents))).toEqual([
      { localOnly: { newValue: 1 } },
    ]);
    expect(JSON.parse(JSON.stringify(syncEvents))).toEqual([
      { syncOnly: { newValue: 2 } },
    ]);
    expect(JSON.parse(JSON.stringify(globalEvents))).toEqual([
      {
        changes: { localOnly: { newValue: 1 } },
        areaName: "local",
      },
      {
        changes: { syncOnly: { newValue: 2 } },
        areaName: "sync",
      },
    ]);

    sandbox.__background.chrome.storage.local.onChanged.removeListener(
      localListener,
    );
    expect(sandbox.__background.chrome.storage.onChanged.hasListeners()).toBe(
      true,
    );
    sandbox.__background.chrome.storage.onChanged.removeListener(
      globalListener,
    );
    expect(sandbox.__background.chrome.storage.onChanged.hasListeners()).toBe(
      false,
    );
    await sandbox.__content.chrome.storage.local.set({ ignored: true });
    expect(localEvents).toHaveLength(1);
    expect(globalEvents).toHaveLength(2);
  });

  it("isolates local and sync physical keys, enumeration, and clear", async () => {
    const code = await generateBuildPolyfillString(
      "userscript",
      {},
      { _id: "fixture" },
    );
    const sandbox = createSandbox();
    const values = new Map([["unrelated-manager-key", "untouched"]]);
    sandbox.GM.setValue = async (key, value) => values.set(key, value);
    sandbox.GM.getValue = async (key) => values.get(key);
    sandbox.GM.listValues = async () => [...values.keys()];
    sandbox.GM.deleteValue = async (key) => values.delete(key);
    vm.createContext(sandbox);
    vm.runInContext(
      `${code}\nglobalThis.__builtContext = buildPolyfill();`,
      sandbox,
    );

    const { local, sync } = sandbox.__builtContext.chrome.storage;
    await local.set({ shared: "local", onlyLocal: 1 });
    await sync.set({ shared: "sync", onlySync: 2 });

    expect(JSON.parse(JSON.stringify(await local.get(null)))).toEqual({
      shared: "local",
      onlyLocal: 1,
    });
    expect(JSON.parse(JSON.stringify(await sync.get(null)))).toEqual({
      shared: "sync",
      onlySync: 2,
    });
    expect(
      JSON.parse(JSON.stringify(await local.get({ missing: "fallback" }))),
    ).toEqual({ missing: "fallback" });

    const physicalKeys = [...values.keys()].filter(
      (key) => key !== "unrelated-manager-key",
    );
    expect(physicalKeys).toHaveLength(4);
    expect(physicalKeys).not.toContain("shared");
    expect(physicalKeys.some((key) => key.includes(":local:shared"))).toBe(
      true,
    );
    expect(physicalKeys.some((key) => key.includes(":sync:shared"))).toBe(true);

    await local.clear();
    expect(JSON.parse(JSON.stringify(await local.get(null)))).toEqual({});
    expect(JSON.parse(JSON.stringify(await sync.get(null)))).toEqual({
      shared: "sync",
      onlySync: 2,
    });
    expect(values.get("unrelated-manager-key")).toBe("untouched");
  });

  it("supports callback storage calls without also returning a promise", async () => {
    const code = await generateBuildPolyfillString(
      "userscript",
      {},
      { _id: "fixture" },
    );
    const sandbox = createSandbox();
    const values = new Map();
    sandbox.GM.setValue = async (key, value) => values.set(key, value);
    sandbox.GM.getValue = async (key) => values.get(key);
    sandbox.GM.listValues = async () => [...values.keys()];
    vm.createContext(sandbox);
    vm.runInContext(
      `${code}\nglobalThis.__builtContext = buildPolyfill();`,
      sandbox,
    );

    await sandbox.__builtContext.chrome.storage.local.set({ answer: 42 });

    const result = await new Promise((resolve) => {
      const returned = sandbox.__builtContext.chrome.storage.local.get(
        "answer",
        resolve,
      );
      expect(returned).toBeUndefined();
    });
    expect(JSON.parse(JSON.stringify(result))).toEqual({ answer: 42 });
  });

  it("rejects event-bus messages from unregistered windows and with wrong tokens", async () => {
    const code = await generateBuildPolyfillString(
      "userscript",
      {},
      { _id: "fixture" },
    );
    const sandbox = createSandbox();
    vm.createContext(sandbox);
    vm.runInContext(
      `${code}\nbuildPolyfill(); globalThis.__bus = TO_USERSCRIPT_EVENT_BUSES.get("fixture:page");`,
      sandbox,
    );

    const received = [];
    sandbox.__bus.on("probe", (payload) => received.push(payload));
    const trustedChild = { postMessage: vi.fn() };
    const hostileWindow = { postMessage: vi.fn() };
    const envelope = (channelToken) => ({
      __toUserscriptEventBus: true,
      scopeId: "fixture",
      channelToken,
      event: "probe",
      payload: "accepted",
    });

    sandbox.window.dispatchMessage(envelope("a".repeat(64)), hostileWindow);
    sandbox.__bus.addTrustedChild(trustedChild);
    sandbox.window.dispatchMessage(envelope("wrong".repeat(13)), trustedChild);
    expect(received).toEqual([]);

    sandbox.window.dispatchMessage(envelope("a".repeat(64)), trustedChild);
    expect(received).toEqual(["accepted"]);

    sandbox.__bus.emit("probe", "outbound", { to: hostileWindow });
    expect(hostileWindow.postMessage).not.toHaveBeenCalled();
    sandbox.__bus.emit("probe", "outbound", { to: trustedChild });
    expect(trustedChild.postMessage).toHaveBeenCalledOnce();
    expect(trustedChild.postMessage.mock.calls[0][0]).toMatchObject({
      __toUserscriptEventBus: true,
      channelToken: "a".repeat(64),
      event: "probe",
      payload: "outbound",
    });
  });

  it("serves privileged abstraction methods only over a registered private port", async () => {
    const code = await generateBuildPolyfillString(
      "userscript",
      {},
      { _id: "fixture" },
    );
    const sandbox = createSandbox();
    const values = new Map([["private", "stored-value"]]);
    sandbox.GM.getValue = async (key) => values.get(key);
    sandbox.GM.listValues = async () => [...values.keys()];
    vm.createContext(sandbox);
    vm.runInContext(
      `${code}\n` +
        `globalThis.__registerBridge = _registerToUserscriptAbstractionPort;`,
      sandbox,
    );

    const hostileWindow = { postMessage: vi.fn() };
    const bridge = new MessageChannel();
    const responses = [];
    bridge.port2.on("message", (message) => responses.push(message));
    const request = (channelToken, requestId) => ({
      __toUserscriptAbstraction: true,
      type: "request",
      channelToken,
      requestId,
      method: "_storageGet",
      args: ["private"],
    });

    sandbox.window.dispatchMessage(request("a".repeat(64), 1), hostileWindow);
    sandbox.__registerBridge(bridge.port1, "a".repeat(64));
    bridge.port2.postMessage(request("b".repeat(64), 2));
    await new Promise((resolve) => setImmediate(resolve));
    expect(hostileWindow.postMessage).not.toHaveBeenCalled();
    expect(responses).toEqual([]);

    bridge.port2.postMessage(request("a".repeat(64), 3));
    await vi.waitFor(() => expect(responses).toHaveLength(1));
    expect(responses[0]).toMatchObject({
      __toUserscriptAbstraction: true,
      type: "response",
      channelToken: "a".repeat(64),
      requestId: 3,
      success: true,
      result: { private: "stored-value" },
    });
    bridge.port1.close();
    bridge.port2.close();
  });
});
