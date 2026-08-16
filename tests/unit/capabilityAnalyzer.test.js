const {
  CAPABILITY_PROFILES,
  CAPABILITY_STATUSES,
  analyzeCapabilities,
  collectApiPaths,
  resolveApiCapability,
} = require("../../src/capabilityAnalyzer");

function getFinding(report, capability) {
  const finding = report.findings.find(
    (candidate) => candidate.capability === capability,
  );
  expect(finding, `missing finding for ${capability}`).toBeDefined();
  return finding;
}

describe("capability profile data", () => {
  it("exports deeply immutable, explicit target profiles", () => {
    expect(CAPABILITY_STATUSES).toEqual([
      "supported",
      "polyfilled",
      "partial",
      "unsupported",
    ]);
    expect(Object.isFrozen(CAPABILITY_PROFILES)).toBe(true);
    expect(Object.keys(CAPABILITY_PROFILES)).toEqual(["quoid"]);
    expect(Object.isFrozen(CAPABILITY_PROFILES.quoid.capabilities)).toBe(true);
    expect(
      Object.isFrozen(
        CAPABILITY_PROFILES.quoid.capabilities["contentScripts.documentStart"]
          .requirements,
      ),
    ).toBe(true);

    expect(CAPABILITY_PROFILES.quoid.capabilities.cookies.status).toBe(
      "unsupported",
    );
    expect(CAPABILITY_PROFILES.quoid.capabilities.windows.status).toBe(
      "unsupported",
    );
    expect(CAPABILITY_PROFILES.quoid.capabilities.alarms.status).toBe(
      "unsupported",
    );
    expect(CAPABILITY_PROFILES.quoid.capabilities.permissions.status).toBe(
      "unsupported",
    );
  });
});

describe("WebExtension API detection", () => {
  it("detects chrome/browser members, bracket access, and optional chaining", () => {
    const paths = collectApiPaths(`
      chrome.history.search({ text: "" });
      browser?.identity?.launchWebAuthFlow({ interactive: true });
      chrome["storage"]["local"].get("nightMode");
      globalThis.chrome.runtime?.sendMessage({ ready: true });
      window.browser?.tabs?.query({ active: true });
    `);

    expect(paths).toEqual([
      "history.search",
      "identity.launchWebAuthFlow",
      "runtime.sendMessage",
      "storage.local.get",
      "tabs.query",
    ]);
  });

  it("tracks root, namespace, method, and destructuring aliases", () => {
    const paths = collectApiPaths(`
      const ext = browser;
      const { history: visits, downloads: fileDownloads } = ext;
      const tabsApi = chrome?.tabs;
      const { sendMessage } = browser.runtime;
      visits.search({ text: "reddit" });
      fileDownloads?.download({ url: "https://example.test/file" });
      tabsApi?.query({ currentWindow: true });
      sendMessage({ type: "ready" });
    `);

    expect(paths).toEqual([
      "downloads.download",
      "history.search",
      "runtime.sendMessage",
      "tabs.query",
    ]);
  });

  it("resolves alias chains without rescanning the source", () => {
    const paths = collectApiPaths(`
      const runtimeAlias = laterAlias;
      const laterAlias = finalAlias;
      const finalAlias = chrome.runtime;
      runtimeAlias.getManifest();
    `);

    expect(paths).toEqual(["runtime.getManifest"]);
  });

  it("fails reused aliases closed instead of oscillating", () => {
    const assignments = Array.from(
      { length: 2_000 },
      (_, index) =>
        `api = ${index % 2 ? "browser.downloads" : "chrome.tabs"}; api.query();`,
    ).join("\n");

    expect(collectApiPaths(`let api; ${assignments}`)).toEqual([
      "downloads",
      "tabs",
    ]);
  });

  it("does not report API-looking text in strings, comments, templates, regexes, or object members", () => {
    const paths = collectApiPaths(`
      const text = "chrome.history.search()";
      const template = \`browser.downloads.download()\`;
      const pattern = /chrome\\.cookies\\.getAll/;
      // browser.identity.getAuthToken();
      /* chrome.webRequest.onBeforeRequest.addListener(listener); */
      const mock = { chrome: { tabs: { query() {} } } };
      mock.chrome.tabs.query();
      chrome.i18n.getMessage("name");
    `);

    expect(paths).toEqual(["i18n.getMessage"]);
  });

  it("detects API calls inside template substitutions but ignores template text", () => {
    const paths = collectApiPaths(`
      const rendered = \`literal chrome.cookies.getAll() \${
        browser.history.search({ text: "" })
      } and \${\`nested \${chrome.runtime.getManifest().name}\`}\`;
      const literalOnly = \`browser.downloads.download()\`;
    `);

    expect(paths).toEqual(["history.search", "runtime.getManifest"]);
  });

  it("ignores obvious locally shadowed chrome/browser roots", () => {
    const paths = collectApiPaths(`
      function withChrome(chrome) {
        chrome.history.search({ text: "mock" });
      }
      const withBrowser = (browser) => {
        browser.downloads.download({ url: "mock" });
      };
      const implicit = (chrome) => chrome.cookies.getAll({});
      const mockObject = {
        run(browser) {
          browser.identity.getAuthToken();
        },
      };
      {
        const chrome = { tabs: { query() {} } };
        chrome.tabs.query({ active: true });
      }
      chrome.i18n.getMessage("real");
      globalThis.chrome.runtime.getManifest();
      window.browser.tabs.query({ active: true });
    `);

    expect(paths).toEqual([
      "i18n.getMessage",
      "runtime.getManifest",
      "tabs.query",
    ]);
  });

  it("maps member-level APIs to honest capability buckets", () => {
    expect(resolveApiCapability("tabs.query")).toBe("tabs.query");
    expect(resolveApiCapability("tabs.onUpdated.addListener")).toBe(
      "tabs.events",
    );
    expect(resolveApiCapability("tabs.executeScript")).toBe("scripting");
    expect(resolveApiCapability("runtime.sendNativeMessage")).toBe(
      "nativeMessaging",
    );
    expect(resolveApiCapability("runtime.onStartup.addListener")).toBe(
      "runtime.lifecycle",
    );
    expect(resolveApiCapability("storage.managed.get")).toBe("storage.managed");
    expect(resolveApiCapability("storage.local.getBytesInUse")).toBe(
      "storage.other",
    );
    for (const listenerMethod of [
      "addListener",
      "removeListener",
      "hasListener",
      "hasListeners",
    ]) {
      expect(
        resolveApiCapability(`storage.local.onChanged.${listenerMethod}`),
      ).toBe("storage.events");
      expect(
        resolveApiCapability(`storage.sync.onChanged.${listenerMethod}`),
      ).toBe("storage.events");
    }
    expect(resolveApiCapability("storage.onChanged.addListener")).toBe(
      "storage.events",
    );
    expect(resolveApiCapability("storage.local.onChanged.unknownMethod")).toBe(
      "storage.other",
    );
    expect(resolveApiCapability("storage.local.setAccessLevel")).toBe(
      "storage.other",
    );
    expect(resolveApiCapability("storage.managed.onChanged.addListener")).toBe(
      "storage.managed",
    );
    expect(resolveApiCapability("storage.session.onChanged.addListener")).toBe(
      "storage.session",
    );
    expect(resolveApiCapability("cookies.getAllCookieStores")).toBe(
      "cookies.stores",
    );
    expect(resolveApiCapability("notifications.onClicked.addListener")).toBe(
      "notifications.events",
    );
    expect(resolveApiCapability("runtime.id")).toBe("runtime.identity");
    expect(resolveApiCapability("runtime.reload")).toBe("runtime.lifecycle");
    expect(resolveApiCapability("browserAction.setBadgeText")).toBe("action");
  });
});

describe("analyzeCapabilities", () => {
  const resLikeManifest = {
    manifest_version: 2,
    permissions: [
      "history",
      "identity",
      "downloads",
      "webRequest",
      "tabs",
      "storage",
      "cookies",
      "alarms",
      "https://*.reddit.com/*",
    ],
    content_scripts: [
      {
        matches: ["https://*.reddit.com/*"],
        js: ["foreground.js"],
      },
    ],
    background: {
      scripts: ["background.js"],
    },
    browser_action: {
      default_popup: "popup.html",
    },
    options_ui: {
      page: "options.html",
    },
  };

  const resLikeSources = {
    "foreground.js": `
      const visits = browser.history;
      visits.search({ text: "" });
      chrome.storage.local.get("nightMode");
      browser.runtime.sendMessage({ type: "load" });
      chrome.tabs.query({ active: true });
      chrome.tabs?.sendMessage(1, { type: "refresh" });
      chrome.windows.getAll();
      chrome.browserAction.setBadgeText({ text: "1" });
      browser.action.setTitle({ title: "RES" });
      chrome.cookies.getAll({ domain: "reddit.com" });
    `,
    "background.js": `
      browser.identity.launchWebAuthFlow({ url: "https://oauth.example" });
      browser.downloads.download({ url: "https://example.test/export" });
      browser.webRequest.onBeforeRequest.addListener(listener, filter);
      chrome.scripting.executeScript({ target: { tabId: 1 }, files: ["x.js"] });
      chrome.alarms.create("sync", { periodInMinutes: 5 });
    `,
  };

  it("classifies StorageArea change events without broadening unsupported storage APIs", () => {
    const report = analyzeCapabilities(
      {},
      {
        "storage-events.js": `
          browser.storage.local.get("ordinary-local-value");
          chrome.storage.local.onChanged.addListener(localListener);
          chrome.storage.local.onChanged.removeListener(localListener);
          chrome.storage.local.onChanged.hasListener(localListener);
          chrome.storage.local.onChanged.hasListeners();

          const syncArea = browser.storage.sync;
          syncArea.set({ ordinarySyncValue: true });
          const { onChanged: syncChanges } = syncArea;
          syncChanges.addListener(syncListener);
          syncChanges.removeListener(syncListener);
          syncChanges.hasListener(syncListener);
          syncChanges.hasListeners();

          browser.storage.onChanged.addListener(globalListener);
          chrome.storage.managed.get("policy");
          browser.storage.session.get("temporary");
          chrome.storage.local.getBytesInUse();
          browser.storage.sync.setAccessLevel({ accessLevel: "trusted_contexts" });
          chrome.storage.local.onChanged.unknownMethod();
        `,
      },
    );

    expect(report.apiPaths).toEqual([
      "storage.local.get",
      "storage.local.getBytesInUse",
      "storage.local.onChanged.addListener",
      "storage.local.onChanged.hasListener",
      "storage.local.onChanged.hasListeners",
      "storage.local.onChanged.removeListener",
      "storage.local.onChanged.unknownMethod",
      "storage.managed.get",
      "storage.onChanged.addListener",
      "storage.session.get",
      "storage.sync.onChanged.addListener",
      "storage.sync.onChanged.hasListener",
      "storage.sync.onChanged.hasListeners",
      "storage.sync.onChanged.removeListener",
      "storage.sync.set",
      "storage.sync.setAccessLevel",
    ]);

    expect(getFinding(report, "storage.local")).toMatchObject({
      status: "polyfilled",
      required: true,
    });
    expect(getFinding(report, "storage.sync")).toMatchObject({
      status: "partial",
      required: true,
    });
    expect(getFinding(report, "storage.events")).toMatchObject({
      status: "partial",
      required: true,
    });
    expect(
      getFinding(report, "storage.events").evidence.map(({ value }) => value),
    ).toEqual([
      "storage.local.onChanged.addListener",
      "storage.local.onChanged.hasListeners",
      "storage.local.onChanged.hasListener",
      "storage.local.onChanged.removeListener",
      "storage.onChanged.addListener",
      "storage.sync.onChanged.addListener",
      "storage.sync.onChanged.hasListeners",
      "storage.sync.onChanged.hasListener",
      "storage.sync.onChanged.removeListener",
    ]);
    expect(getFinding(report, "storage.managed").status).toBe("unsupported");
    expect(getFinding(report, "storage.session").status).toBe("unsupported");
    expect(getFinding(report, "storage.other")).toMatchObject({
      status: "unsupported",
      required: true,
    });
    expect(
      getFinding(report, "storage.other").evidence.map(({ value }) => value),
    ).toEqual([
      "storage.local.getBytesInUse",
      "storage.local.onChanged.unknownMethod",
      "storage.sync.setAccessLevel",
    ]);
  });

  it("reports RES-like blockers and never promotes no-op stubs", () => {
    const report = analyzeCapabilities(resLikeManifest, resLikeSources);

    expect(report.target).toBe("quoid");
    expect(report.viability).toBe("blocked");
    expect(report.apiPaths).toEqual([
      "action.setTitle",
      "alarms.create",
      "browserAction.setBadgeText",
      "cookies.getAll",
      "downloads.download",
      "history.search",
      "identity.launchWebAuthFlow",
      "runtime.sendMessage",
      "scripting.executeScript",
      "storage.local.get",
      "tabs.query",
      "tabs.sendMessage",
      "webRequest.onBeforeRequest.addListener",
      "windows.getAll",
    ]);

    expect(getFinding(report, "history").status).toBe("unsupported");
    expect(getFinding(report, "identity").status).toBe("unsupported");
    expect(getFinding(report, "downloads.download").status).toBe("unsupported");
    expect(getFinding(report, "webRequest").status).toBe("unsupported");
    expect(getFinding(report, "scripting").status).toBe("unsupported");
    expect(getFinding(report, "windows").status).toBe("unsupported");
    expect(getFinding(report, "action").status).toBe("unsupported");
    expect(getFinding(report, "alarms").status).toBe("unsupported");
    expect(getFinding(report, "cookies").status).toBe("unsupported");
    expect(getFinding(report, "background.persistent").status).toBe(
      "unsupported",
    );

    expect(getFinding(report, "tabs.query").status).toBe("partial");
    expect(getFinding(report, "tabs.messaging").status).toBe("unsupported");
    expect(getFinding(report, "runtime.messaging").status).toBe("partial");
    expect(getFinding(report, "storage.local").status).toBe("polyfilled");
    expect(getFinding(report, "contentScripts").status).toBe("supported");
    expect(getFinding(report, "actionUi").status).toBe("partial");
  });

  it("uses compatible/degraded/blocked viability deterministically", () => {
    const compatible = analyzeCapabilities(
      {
        content_scripts: [{ matches: ["https://example.test/*"] }],
      },
      {
        "z.js": "chrome.storage.local.get('key');",
        "a.js": "chrome.runtime.getManifest();",
      },
    );
    const compatibleReordered = analyzeCapabilities(
      {
        content_scripts: [{ matches: ["https://example.test/*"] }],
      },
      {
        "a.js": "chrome.runtime.getManifest();",
        "z.js": "chrome.storage.local.get('key');",
      },
    );
    const degraded = analyzeCapabilities(
      {},
      "chrome.tabs.query({ active: true });",
    );
    const blocked = analyzeCapabilities(
      {},
      "chrome.history.search({ text: '' });",
    );

    expect(compatible.viability).toBe("compatible");
    expect(compatible).toEqual(compatibleReordered);
    expect(degraded.viability).toBe("degraded");
    expect(blocked.viability).toBe("blocked");
  });

  it("reports document-start scheduling as degraded for Quoid", () => {
    const manifest = {
      content_scripts: [
        {
          matches: ["https://example.test/*"],
          js: ["early.js"],
          run_at: "document_start",
        },
      ],
    };

    const report = analyzeCapabilities(manifest, {});
    expect(report.viability).toBe("degraded");
    expect(getFinding(report, "contentScripts.documentStart")).toMatchObject({
      status: "partial",
      required: true,
      evidence: [
        {
          kind: "manifest-feature",
          value: "content_scripts.run_at:document_start",
          optional: false,
        },
      ],
    });
  });

  it("blocks ignored content-script world and fallback-origin semantics", () => {
    const report = analyzeCapabilities({
      content_scripts: [
        {
          matches: ["https://example.test/*"],
          js: ["main.js"],
          css: ["user.css"],
          match_about_blank: true,
          match_origin_as_fallback: true,
          world: "MAIN",
          css_origin: "user",
        },
      ],
    });

    expect(report.viability).toBe("blocked");
    expect(getFinding(report, "contentScripts.fallbackOrigins").status).toBe(
      "unsupported",
    );
    expect(getFinding(report, "contentScripts.mainWorld").status).toBe(
      "unsupported",
    );
    expect(getFinding(report, "contentScripts.userCssOrigin").status).toBe(
      "unsupported",
    );
  });

  it("reports manifest CSS and web-accessible resources as CSP-sensitive", () => {
    const report = analyzeCapabilities(
      {
        content_scripts: [
          {
            matches: ["https://example.test/*"],
            css: ["theme.css"],
          },
        ],
        web_accessible_resources: ["images/icon.svg"],
      },
      {},
    );

    expect(report.viability).toBe("degraded");
    expect(getFinding(report, "contentScripts.css").status).toBe("partial");
    expect(getFinding(report, "webAccessibleResources").status).toBe("partial");
  });

  it("reports global fetch as a required GM-XHR semantic downgrade", () => {
    const report = analyzeCapabilities(
      {},
      {
        "network.js": `
          fetch("https://api.example/data", { credentials: "include" });
          globalThis.fetch(new Request("https://api.example/other"));
          const client = { fetch() {} };
          client.fetch("not-global");
        `,
      },
    );
    const webFetch = getFinding(report, "webFetch");

    expect(webFetch).toMatchObject({ status: "partial", required: true });
    expect(webFetch.description).toContain("GM.xmlHttpRequest");
    expect(webFetch.description).toContain("Request");
    expect(webFetch.description).toContain("Response");
    expect(webFetch.description).toContain("CORS");
    expect(webFetch.evidence).toEqual([
      {
        kind: "source-semantics",
        value: "global fetch call",
        source: "network.js",
        optional: false,
      },
    ]);
    expect(report.viability).toBe("degraded");

    const shadowed = analyzeCapabilities(
      {},
      `function request(fetch) { fetch("mock"); }
       const client = { fetch() {} };
       client.fetch("mock");`,
    );
    expect(
      shadowed.findings.some((finding) => finding.capability === "webFetch"),
    ).toBe(false);
  });

  it("reports wrapper-sensitive multi-file, strict, and module execution", () => {
    const report = analyzeCapabilities(
      {
        content_scripts: [
          {
            matches: ["https://one.example/*"],
            js: ["first.js", "second.js"],
          },
          {
            matches: ["https://two.example/*"],
            js: ["third.js"],
          },
        ],
        background: {
          service_worker: "worker.js",
          type: "module",
        },
      },
      {
        "first.js": `"use strict"; window.first = true;`,
        "second.js": "window.second = true;",
        "third.js": "window.third = true;",
        "worker.js": "export const ready = true;",
      },
    );
    const execution = getFinding(report, "sourceExecution");

    expect(execution).toMatchObject({ status: "partial", required: true });
    expect(execution.description).toContain("async functions");
    expect(execution.description).toContain("strict mode");
    expect(execution.description).toContain("module");
    expect(execution.description).toContain("document.defaultView");
    expect(execution.description).toContain("native manager window");
    expect(execution.requirements).toContain(
      "Review cross-file globals, top-level declarations/this, strict-mode assumptions, module imports/exports, and document.defaultView traversal",
    );
    expect(execution.evidence).toEqual([
      {
        kind: "manifest-feature",
        value: "background.service_worker:generated async proxy/with wrapper",
        optional: false,
      },
      {
        kind: "manifest-feature",
        value: "background.service_worker:type=module",
        optional: false,
      },
      {
        kind: "manifest-feature",
        value: "content_scripts:2 JavaScript registrations",
        optional: false,
      },
      {
        kind: "manifest-feature",
        value: "content_scripts[0].js:2 files",
        optional: false,
      },
      {
        kind: "manifest-feature",
        value: "content_scripts[0].js:generated async proxy/with wrapper",
        optional: false,
      },
      {
        kind: "manifest-feature",
        value: "content_scripts[1].js:generated async proxy/with wrapper",
        optional: false,
      },
      {
        kind: "source-semantics",
        value: "source-level use strict directive",
        source: "first.js",
        optional: false,
      },
    ]);
  });

  it("reports the execution wrapper for single-file content and background JavaScript", () => {
    const contentReport = analyzeCapabilities(
      {
        content_scripts: [
          {
            matches: ["https://example.test/*"],
            js: ["content.js"],
          },
        ],
      },
      {
        "content.js":
          "document.documentElement.dataset.realm = document.defaultView === window ? 'native' : 'proxy';",
      },
    );
    const contentExecution = getFinding(contentReport, "sourceExecution");
    expect(contentExecution).toMatchObject({
      status: "partial",
      required: true,
      evidence: [
        {
          kind: "manifest-feature",
          value: "content_scripts[0].js:generated async proxy/with wrapper",
          optional: false,
        },
      ],
    });
    expect(contentExecution.description).toContain("document.defaultView");
    expect(contentReport.viability).toBe("degraded");

    const backgroundReport = analyzeCapabilities(
      {
        background: {
          scripts: ["background.js"],
          persistent: false,
        },
      },
      { "background.js": "globalThis.backgroundReady = true;" },
    );
    expect(getFinding(backgroundReport, "sourceExecution")).toMatchObject({
      status: "partial",
      required: true,
      evidence: [
        {
          kind: "manifest-feature",
          value: "background.scripts:generated async proxy/with wrapper",
          optional: false,
        },
      ],
    });
  });

  it("reports approximate idle-callback fallback semantics without flagging shadowed helpers", () => {
    const report = analyzeCapabilities(
      {},
      {
        "idle.js": `
          requestIdleCallback(run, { timeout: 250 });
          window.cancelIdleCallback(callbackId);
        `,
      },
    );
    const idle = getFinding(report, "webPlatform.requestIdleCallback");

    expect(idle).toMatchObject({ status: "partial", required: true });
    expect(idle.description).toContain("preserved when both");
    expect(idle.description).toContain("approximate");
    expect(idle.evidence).toEqual([
      {
        kind: "source-semantics",
        value: "global cancelIdleCallback call",
        source: "idle.js",
        optional: false,
      },
      {
        kind: "source-semantics",
        value: "global requestIdleCallback call",
        source: "idle.js",
        optional: false,
      },
    ]);

    const shadowed = analyzeCapabilities(
      {},
      `function schedule(requestIdleCallback, cancelIdleCallback) {
         requestIdleCallback(run);
         cancelIdleCallback(1);
       }`,
    );
    expect(
      shadowed.findings.some(
        (finding) => finding.capability === "webPlatform.requestIdleCallback",
      ),
    ).toBe(false);
  });

  it("reports Quoid match-scheme narrowing and update-version constraints", () => {
    const report = analyzeCapabilities({
      version: "1.2.3-beta",
      content_scripts: [
        {
          matches: [
            "<all_urls>",
            "file:///*",
            "ftp://downloads.example/*",
            "https://supported.example/*",
          ],
          js: ["main.js"],
        },
      ],
    });

    expect(getFinding(report, "metadata.matches.allUrls")).toMatchObject({
      status: "partial",
      required: true,
    });
    expect(getFinding(report, "metadata.matches.nonHttp")).toMatchObject({
      status: "unsupported",
      required: true,
      evidence: [
        {
          kind: "manifest-metadata",
          value: "content_scripts[0].matches:file:///*",
          optional: false,
        },
        {
          kind: "manifest-metadata",
          value: "content_scripts[0].matches:ftp://downloads.example/*",
          optional: false,
        },
      ],
    });
    expect(getFinding(report, "metadata.version")).toMatchObject({
      status: "partial",
      required: true,
    });
    expect(report.viability).toBe("blocked");
  });

  it("describes Quoid host access without claiming @connect support", () => {
    const report = analyzeCapabilities({
      host_permissions: ["https://api.example/*"],
    });
    const hostAccess = getFinding(report, "hostAccess");

    expect(hostAccess.requirements.join(" ")).toContain(
      "destination-website access",
    );
    expect(hostAccess.requirements.join(" ")).not.toContain("@connect");
  });

  it("reports the all-site bootstrap used when content-script matches are absent", () => {
    const report = analyzeCapabilities({});

    expect(getFinding(report, "metadata.matches.fallback")).toMatchObject({
      status: "partial",
      required: true,
      evidence: [
        {
          kind: "manifest-metadata",
          value: "content_scripts:missing; generated @match *://*/*",
          optional: false,
        },
      ],
    });
    expect(report.viability).toBe("degraded");
  });

  it("lists optional unsupported permissions without blocking required viability", () => {
    const report = analyzeCapabilities(
      {
        optional_permissions: ["history"],
        content_scripts: [{ matches: ["https://example.test/*"] }],
      },
      [],
    );
    const history = getFinding(report, "history");

    expect(history).toMatchObject({
      status: "unsupported",
      required: false,
    });
    expect(history.evidence).toEqual([
      {
        kind: "manifest-permission",
        value: "optional_permissions:history",
        optional: true,
      },
    ]);
    expect(report.viability).toBe("compatible");
  });
});
