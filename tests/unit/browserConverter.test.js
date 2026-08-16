const vm = require("node:vm");

let converter;
let archive;

beforeAll(async () => {
  converter = await import("../../src/browser/converter.js");
  archive = await import("../../src/browser/archive.js");
});

const encode = (value) => new TextEncoder().encode(value);

function fixtureFiles(overrides = {}, extraEntries = []) {
  const manifest = {
    manifest_version: 3,
    name: "Browser fixture",
    version: "1.2.3",
    description: "Converted without an upload",
    content_scripts: [
      {
        matches: ["https://example.com/*"],
        js: ["content/main.js"],
        css: ["content/main.css"],
        run_at: "document_idle",
      },
    ],
    ...overrides,
  };
  return archive.createExtensionFileMap([
    { name: "fixture/manifest.json", data: encode(JSON.stringify(manifest)) },
    {
      name: "fixture/content/main.js",
      data: encode("chrome.storage.local.set({ browserFixture: true });"),
    },
    {
      name: "fixture/content/main.css",
      data: encode("body { color: green; }"),
    },
    ...extraEntries.map((entry) => ({
      name: `fixture/${entry.name}`,
      data: entry.data instanceof Uint8Array ? entry.data : encode(entry.data),
    })),
  ]).files;
}

describe("browser conversion core", () => {
  it("builds a Quoid userscript and deterministic compatibility report in memory", async () => {
    const result = await converter.convertBrowserExtension({
      files: fixtureFiles(),
    });

    expect(result.report.target).toBe("quoid");
    expect(result.compatibility.viability).toBe("degraded");
    expect(result.compatibility.findings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          capability: "contentScripts.css",
          status: "partial",
        }),
      ]),
    );
    expect(result.userscript).toContain("// ==UserScript==");
    expect(result.userscript).toContain("// @inject-into content");
    expect(result.userscript).not.toContain("// @namespace");
    expect(result.userscript).toContain("// @grant       GM.setValue");
    expect(result.userscript).toContain("// @grant       GM.getValue");
    expect(result.userscript).toContain("// @grant       GM.listValues");
    expect(result.userscript).toContain("// @grant       GM.addStyle");
    expect(result.userscript).not.toContain("// @grant       GM.deleteValue");
    expect(result.userscript).not.toContain(
      "// @grant       GM.xmlHttpRequest",
    );
    expect(result.userscript).not.toContain("// @grant       GM.openInTab");
    expect(result.userscript).toContain("browserFixture");
    expect(result.stats).toMatchObject({ jsFiles: 1, cssFiles: 1 });
    expect(() => new vm.Script(result.userscript)).not.toThrow();
  });

  it("normalizes leading-slash packaged resources across browser conversion", async () => {
    const files = fixtureFiles(
      {
        content_scripts: [
          {
            matches: ["https://example.com/*"],
            js: ["/content/main.js"],
            css: ["/content/main.css"],
          },
        ],
        background: { scripts: ["/background/main.js"] },
        options_page: "/ui/options.html",
        icons: { 48: "/icons/icon.png" },
        web_accessible_resources: ["/assets/exposed.txt"],
      },
      [
        {
          name: "background/main.js",
          data: "globalThis.rootRelativeBackground = true;",
        },
        { name: "ui/options.html", data: "<p>Root-relative options</p>" },
        { name: "icons/icon.png", data: new Uint8Array([1, 2, 3]) },
        { name: "assets/exposed.txt", data: "root-relative resource" },
      ],
    );

    const result = await converter.convertBrowserExtension({ files });

    expect(result.stats).toMatchObject({
      jsFiles: 1,
      cssFiles: 1,
      backgroundScripts: 1,
      bundledAssets: 2,
    });
    expect(result.userscript).toContain("browserFixture");
    expect(result.userscript).toContain("rootRelativeBackground");
    expect(result.userscript).toContain("Root-relative options");
    expect(result.userscript).toContain("root-relative resource");
    expect(result.userscript).toContain("data:image/png;base64,AQID");
  });

  it.each([
    "//host/content.js",
    "https://example.test/content.js",
    "file:///etc/passwd",
    "C:/secret.js",
    "content\\main.js",
    "content//main.js",
    "../outside.js",
  ])("rejects unsafe browser resource reference %s", async (resourcePath) => {
    const files = fixtureFiles({
      content_scripts: [
        { matches: ["https://example.com/*"], js: [resourcePath] },
      ],
    });

    await expect(
      converter.convertBrowserExtension({ files }),
    ).rejects.toMatchObject({ code: "ERR_UNSAFE_EXTENSION_PATH" });
  });

  it("emits grant none when packaged source uses no privileged adapter", async () => {
    const files = fixtureFiles({
      content_scripts: [
        {
          matches: ["https://example.com/*"],
          js: ["content/main.js"],
          run_at: "document_idle",
        },
      ],
    });
    files.set(
      "content/main.js",
      encode("document.documentElement.dataset.browserFixture = 'ready';"),
    );
    const result = await converter.convertBrowserExtension({ files });

    expect(result.userscript).toContain("// @grant       none");
    expect(result.userscript).not.toContain("// @grant       GM.");
  });

  it("scans packaged page source when deriving grants", async () => {
    const files = fixtureFiles({ options_page: "options.html" }, [
      {
        name: "options.html",
        data: "<!doctype html><script>fetch('/settings.json')</script>",
      },
    ]);
    files.set(
      "content/main.js",
      encode("document.documentElement.dataset.browserFixture = 'ready';"),
    );
    const result = await converter.convertBrowserExtension({ files });

    expect(result.userscript).toContain("// @grant       GM.xmlHttpRequest");
    expect(result.userscript).not.toContain("// @grant       GM.setValue");
  });

  it("keeps fallback UI top-frame-only when content scripts need child frames", async () => {
    const files = fixtureFiles(
      {
        content_scripts: [
          {
            matches: ["https://example.com/*"],
            all_frames: true,
            js: ["content/main.js"],
          },
        ],
        action: { default_popup: "popup.html" },
        options_page: "options.html",
      },
      [
        { name: "popup.html", data: "<p>Popup</p>" },
        { name: "options.html", data: "<p>Options</p>" },
      ],
    );

    const result = await converter.convertBrowserExtension({ files });

    expect(result.userscript).not.toContain("// @noframes");
    expect(result.userscript).toContain("if (isTopFrame && OPTIONS_PAGE_PATH)");
    expect(result.userscript).toContain("if (isTopFrame && POPUP_PAGE_PATH)");
    expect(result.userscript).toContain("if (!_isToUserscriptTopFrame())");
  });

  it("emits noframes for the no-content browser fallback", async () => {
    const files = fixtureFiles(
      {
        content_scripts: [],
        options_page: "options.html",
      },
      [{ name: "options.html", data: "<p>Options</p>" }],
    );
    const result = await converter.convertBrowserExtension({ files });

    expect(result.userscript).toContain("// @match       *://*/*");
    expect(result.userscript).toContain("// @noframes");
  });

  it("reports required APIs that Quoid Userscripts cannot provide", async () => {
    const files = fixtureFiles({ permissions: ["bookmarks"] });
    const result = await converter.convertBrowserExtension({ files });

    expect(result.compatibility.viability).toBe("blocked");
    expect(result.compatibility.findings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          capability: "bookmarks",
          status: "unsupported",
          required: true,
        }),
      ]),
    );
    expect(result.warnings.join("\n")).toMatch(/unsupported: bookmarks/);
  });

  it("preserves same-named polyfill source instead of substituting it", async () => {
    const source = "globalThis.customPolyfillWasPreserved = true;";
    const files = fixtureFiles(
      {
        content_scripts: [
          {
            matches: ["https://example.com/*"],
            js: ["browser-polyfill.js"],
          },
        ],
      },
      [{ name: "browser-polyfill.js", data: source }],
    );

    const result = await converter.convertBrowserExtension({ files });
    expect(result.userscript).toContain(source);
  });

  it("does not fabricate a missing formerly-replaced browser script", async () => {
    const files = fixtureFiles({
      content_scripts: [
        { matches: ["https://example.com/*"], js: ["ExtPay.js"] },
      ],
    });

    await expect(converter.convertBrowserExtension({ files })).rejects.toThrow(
      /ExtPay\.js/,
    );
  });

  it("keeps per-registration excludes in the runtime instead of under-injecting globally", async () => {
    const files = fixtureFiles({
      content_scripts: [
        {
          matches: ["https://example.com/*"],
          exclude_matches: ["https://example.com/private/*"],
          js: ["content/main.js"],
        },
        {
          matches: ["https://example.com/private/*"],
          js: ["content/main.js"],
        },
      ],
    });
    const result = await converter.convertBrowserExtension({ files });

    expect(result.userscript).not.toMatch(/^\/\/ @exclude-match/m);
    expect(result.userscript).toContain(
      '"excludeMatches":["https://example.com/private/*"]',
    );
  });

  it("recursively inlines packaged images and fonts referenced by content-script CSS", async () => {
    const files = fixtureFiles({}, [
      { name: "assets/pixel.png", data: new Uint8Array([137, 80, 78, 71]) },
      { name: "assets/font.woff2", data: new Uint8Array([119, 79, 70, 50]) },
    ]);
    files.set(
      "content/main.css",
      encode(
        'body { background: url("../assets/pixel.png") } @font-face { src: url("../assets/font.woff2") }',
      ),
    );
    const result = await converter.convertBrowserExtension({ files });

    expect(result.userscript).toContain("data:image/png;base64,");
    expect(result.userscript).toContain("data:font/woff2;base64,");
    expect(result.userscript).not.toContain("../assets/font.woff2");
  });

  it.each([
    [
      "a packaged CSS asset",
      () => {
        const files = fixtureFiles();
        files.set(
          "content/main.css",
          encode('body { background: url("../assets/missing.png") }'),
        );
        return files;
      },
      /Could not inline.*missing\.png/,
    ],
    [
      "a declared options page",
      () => fixtureFiles({ options_page: "missing.html" }),
      /declared options page/,
    ],
  ])(
    "fails clearly when %s is missing",
    async (_label, createFiles, message) => {
      await expect(
        converter.convertBrowserExtension({ files: createFiles() }),
      ).rejects.toThrow(message);
    },
  );

  it("omits safe missing exact web-accessible resources with report evidence", async () => {
    const files = fixtureFiles({
      web_accessible_resources: [
        { resources: ["z-missing.js", "/a-missing.js", "z-missing.js"] },
      ],
    });

    const result = await converter.convertBrowserExtension({ files });
    const finding = result.compatibility.findings.find(
      ({ capability }) => capability === "webAccessibleResources",
    );

    expect(result.stats.bundledAssets).toBe(0);
    expect(
      finding.evidence
        .filter(({ kind }) => kind === "missing-packaged-resource")
        .map(({ value }) => value),
    ).toEqual(["a-missing.js", "z-missing.js"]);
    expect(finding.description).toContain(
      'Missing declared packaged web-accessible resources were omitted: "a-missing.js", "z-missing.js".',
    );
    expect(finding.description).toContain(
      "relative URL that may resolve against the current page origin",
    );
    expect(result.warnings.join("\n")).toMatch(
      /partial: webAccessibleResources[\s\S]*"a-missing\.js", "z-missing\.js"/,
    );
    expect(result.report.compatibility).toBe(result.compatibility);
    expect(result.userscript).toContain("missing-packaged-resource");
  });

  it("keeps unsafe and non-file web-accessible resources fatal", async () => {
    await expect(
      converter.convertBrowserExtension({
        files: fixtureFiles({
          web_accessible_resources: ["../outside.txt"],
        }),
      }),
    ).rejects.toMatchObject({ code: "ERR_UNSAFE_EXTENSION_PATH" });

    await expect(
      converter.convertBrowserExtension({
        files: fixtureFiles({ web_accessible_resources: ["assets"] }, [
          { name: "assets/child.txt", data: "not a regular file target" },
        ]),
      }),
    ).rejects.toThrow(/not a regular file/);
  });

  it("processes web-accessible resources when popup and options share a page", async () => {
    const files = fixtureFiles(
      {
        options_page: "ui.html",
        action: { default_popup: "ui.html" },
        web_accessible_resources: ["extra.txt"],
      },
      [
        { name: "ui.html", data: "<!doctype html><p>Shared UI</p>" },
        { name: "extra.txt", data: "still bundled" },
      ],
    );
    const result = await converter.convertBrowserExtension({ files });

    expect(result.stats.bundledAssets).toBe(2);
    expect(result.userscript).toContain("Shared UI");
    expect(result.userscript).toContain("still bundled");
  });

  it("inlines page media references without rewriting navigation links", async () => {
    const files = fixtureFiles({ options_page: "ui.html" }, [
      {
        name: "ui.html",
        data: '<base href="./"><a href="next.html">Next</a><img src=small.png srcset="small.png 1x, large.png 2x"><video poster=poster.jpg></video>',
      },
      { name: "small.png", data: new Uint8Array([1]) },
      { name: "large.png", data: new Uint8Array([2]) },
      { name: "poster.jpg", data: new Uint8Array([3]) },
    ]);

    const result = await converter.convertBrowserExtension({ files });
    expect(result.userscript).toContain('<base href=\\"./\\">');
    expect(result.userscript).toContain('<a href=\\"next.html\\">');
    expect(result.userscript).not.toContain("src=small.png");
    expect(result.userscript).not.toContain("poster=poster.jpg");
    expect(result.userscript).toContain("data:image/png;base64,");
    expect(result.userscript).toContain("data:image/jpeg;base64,");
  });

  it.each([
    ["content script", "content/main.js", /required content-script resources/],
    ["content style", "content/main.css", /required content-script resources/],
  ])(
    "fails instead of replacing a missing %s with empty source",
    async (_label, missingPath, message) => {
      const files = fixtureFiles();
      files.delete(missingPath);

      await expect(
        converter.convertBrowserExtension({ files }),
      ).rejects.toThrow(message);
    },
  );

  it("fails instead of replacing a missing background script with empty source", async () => {
    const files = fixtureFiles({
      background: { scripts: ["background/missing.js"] },
    });

    await expect(converter.convertBrowserExtension({ files })).rejects.toThrow(
      /required background scripts[\s\S]*background\/missing\.js/,
    );
  });

  it("uses a non-enumerable document property for the startup guard", async () => {
    const result = await converter.convertBrowserExtension({
      files: fixtureFiles(),
    });

    expect(result.userscript).toMatch(
      /const TO_USERSCRIPT_STARTUP_MARKER = "__toUserscriptStarted_browser-fixture-[0-9a-f]{16}"/,
    );
    expect(result.userscript).toMatch(
      /Object\.prototype\.hasOwnProperty\.call\(\s*document,\s*TO_USERSCRIPT_STARTUP_MARKER,?\s*\)/,
    );
    expect(result.userscript).toContain(
      "Object.defineProperty(document, TO_USERSCRIPT_STARTUP_MARKER",
    );
    expect(result.userscript).toContain("enumerable: false");
    expect(result.userscript).toContain(
      'TO_USERSCRIPT_STARTUP_STATE.state = "complete"',
    );
    expect(result.userscript).toContain(
      'TO_USERSCRIPT_STARTUP_STATE.state = "failed"',
    );
    expect(result.userscript).not.toContain(
      "document.documentElement?.setAttribute(TO_USERSCRIPT_STARTUP_MARKER",
    );
  });

  it("executes pseudo-background source against the extension global proxy", async () => {
    const source = converter.browserConverterInternals.buildBackground(
      {
        "background.js":
          "globalThis.boundCorrectly = this === globalThis; extensionFetch('https://example.test/');",
      },
      "Background fixture",
    );
    const extensionFetch = vi.fn();
    const executionGlobal = { extensionFetch };
    executionGlobal.globalThis = executionGlobal;
    const sandbox = vm.createContext({
      buildPolyfill: () => ({ globalThis: executionGlobal }),
      _log: () => {},
    });

    vm.runInContext(
      `${source}\nglobalThis.__start = START_BACKGROUND_SCRIPT;`,
      sandbox,
    );
    await sandbox.__start();

    expect(executionGlobal.boundCorrectly).toBe(true);
    expect(extensionFetch).toHaveBeenCalledWith("https://example.test/");
    expect(source).toMatch(/with\s*\(this\)/);
    expect(source).toMatch(
      /executeBackgroundScripts\.call\(\s*backgroundPolyfill\.globalThis \|\| backgroundPolyfill/,
    );
  });

  it("isolates background-file runtime failures", async () => {
    const source = converter.browserConverterInternals.buildBackground(
      {
        "first.js": 'globalThis.beforeFailure = true; throw new Error("boom");',
        "second.js": "globalThis.afterFailure = true;",
      },
      "Background failure fixture",
    );
    const executionGlobal = {};
    executionGlobal.globalThis = executionGlobal;
    const errors = [];
    const sandbox = vm.createContext({
      buildPolyfill: () => ({ globalThis: executionGlobal }),
      _log: () => {},
      _error: (...args) => errors.push(args),
    });

    vm.runInContext(
      `${source}\nglobalThis.__start = START_BACKGROUND_SCRIPT;`,
      sandbox,
    );
    await sandbox.__start();

    expect(executionGlobal.beforeFailure).toBe(true);
    expect(executionGlobal.afterFailure).toBe(true);
    expect(errors).toHaveLength(1);
    expect(errors[0][0]).toContain("first.js");
  });

  it("preserves classic-script boundaries and extension comment text", async () => {
    const files = fixtureFiles(
      {
        content_scripts: [
          {
            matches: ["https://example.com/*"],
            js: ["first.js", "second.js"],
          },
        ],
      },
      [
        { name: "first.js", data: 'window.values.push("first")' },
        {
          name: "second.js",
          data: "(function () { window.literal = `first\n// --- literal text\nlast`; })()",
        },
      ],
    );
    const result = await converter.convertBrowserExtension({ files });

    expect(
      result.userscript.indexOf('window.values.push("first")'),
    ).toBeLessThan(result.userscript.indexOf("window.literal"));
    expect(result.userscript).toMatch(
      /window\.values\.push\("first"\)[\s\S]*?catch \(error\)[\s\S]*?;\s*try \{[\s\S]*?Content script file: "second\.js"/,
    );
    expect(result.userscript).toContain("`first\n// --- literal text\nlast`");
    expect(result.userscript).not.toContain("// #region literal text");
  });
});
