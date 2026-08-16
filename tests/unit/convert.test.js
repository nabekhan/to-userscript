const fs = require("fs");
const os = require("os");
const path = require("path");
const vm = require("vm");
const { convertExtension } = require("../../src/convert");

describe("complete conversion", () => {
  let outputDir;

  beforeEach(() => {
    outputDir = fs.mkdtempSync(
      path.join(os.tmpdir(), "to-userscript-convert-"),
    );
  });

  afterEach(() => {
    fs.rmSync(outputDir, { recursive: true, force: true });
  });

  it("builds a syntactically valid, self-contained userscript", async () => {
    const outputFile = path.join(outputDir, "basic.user.js");
    const result = await convertExtension({
      inputDir: path.resolve(__dirname, "../fixtures/basic-extension"),
      outputFile,
    });
    const output = fs.readFileSync(outputFile, "utf8");

    expect(result.success).toBe(true);
    expect(result.profile).toBe("quoid");
    expect(result.compatibility.viability).toBe("degraded");
    expect(result.compatibility.findings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          capability: "contentScripts.css",
          status: "partial",
        }),
      ]),
    );
    expect(result.stats).toMatchObject({ jsFiles: 2, cssFiles: 1 });
    expect(output).toContain("// ==UserScript==");
    expect(output).toContain("// @grant       GM.addStyle");
    expect(output).not.toContain("// @grant       GM.setValue");
    expect(output).toContain("Basic conversion fixture");
    expect(output).toContain("__basicFixtureOrder");
    expect(output).toContain("data:image/svg+xml;base64,");
    expect(output).toContain("TO_USERSCRIPT_COMPATIBILITY_REPORT");
    expect(output).toContain('host.attachShadow({ mode: "closed" })');
    expect(output).toContain(
      '"allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox allow-downloads"',
    );
    expect(output).not.toContain("allow-same-origin");
    expect(output).not.toMatch(/\.innerHTML\s*=/);
    expect(output).not.toContain("data-to-userscript-started-");
    expect(output).toContain(
      "Object.defineProperty(document, TO_USERSCRIPT_STARTUP_MARKER",
    );
    expect(
      () => new vm.Script(output, { filename: "basic.user.js" }),
    ).not.toThrow();
  });

  it("writes an optional deterministic compatibility report", async () => {
    const outputFile = path.join(outputDir, "basic.user.js");
    const reportFile = path.join(outputDir, "basic.compatibility.json");
    const result = await convertExtension({
      inputDir: path.resolve(__dirname, "../fixtures/basic-extension"),
      outputFile,
      compatibilityReportFile: reportFile,
    });

    expect(result.compatibilityReportFile).toBe(reportFile);
    expect(JSON.parse(fs.readFileSync(reportFile, "utf8"))).toEqual(
      result.compatibility,
    );
  });

  it("does not clobber an existing output without force", async () => {
    const outputFile = path.join(outputDir, "existing.user.js");
    fs.writeFileSync(outputFile, "existing output");

    await expect(
      convertExtension({
        inputDir: path.resolve(__dirname, "../fixtures/basic-extension"),
        outputFile,
      }),
    ).rejects.toMatchObject({
      originalError: expect.objectContaining({ code: "EEXIST" }),
    });

    expect(fs.readFileSync(outputFile, "utf8")).toBe("existing output");
    expect(fs.readdirSync(outputDir)).toEqual(["existing.user.js"]);
  });

  it("does not clobber an existing compatibility report without force", async () => {
    const outputFile = path.join(outputDir, "report-collision.user.js");
    const reportFile = path.join(outputDir, "existing.compatibility.json");
    fs.writeFileSync(reportFile, "existing report");

    await expect(
      convertExtension({
        inputDir: path.resolve(__dirname, "../fixtures/basic-extension"),
        outputFile,
        compatibilityReportFile: reportFile,
      }),
    ).rejects.toMatchObject({
      originalError: expect.objectContaining({ code: "EEXIST" }),
    });

    expect(fs.readFileSync(reportFile, "utf8")).toBe("existing report");
  });

  it("atomically replaces output and report only when forced", async () => {
    const outputFile = path.join(outputDir, "forced.user.js");
    const reportFile = path.join(outputDir, "forced.compatibility.json");
    fs.writeFileSync(outputFile, "old output");
    fs.writeFileSync(reportFile, "old report");

    const result = await convertExtension({
      inputDir: path.resolve(__dirname, "../fixtures/basic-extension"),
      outputFile,
      compatibilityReportFile: reportFile,
      force: true,
    });

    expect(fs.readFileSync(outputFile, "utf8")).toContain("// ==UserScript==");
    expect(JSON.parse(fs.readFileSync(reportFile, "utf8"))).toEqual(
      result.compatibility,
    );
  });

  it("lets exactly one concurrent no-clobber conversion publish", async () => {
    const outputFile = path.join(outputDir, "concurrent.user.js");
    const config = {
      inputDir: path.resolve(__dirname, "../fixtures/basic-extension"),
      outputFile,
    };

    const results = await Promise.allSettled([
      convertExtension(config),
      convertExtension(config),
    ]);

    expect(results.filter(({ status }) => status === "fulfilled")).toHaveLength(
      1,
    );
    expect(results.filter(({ status }) => status === "rejected")).toHaveLength(
      1,
    );
    expect(fs.readFileSync(outputFile, "utf8")).toContain("// ==UserScript==");
    expect(fs.readdirSync(outputDir)).toEqual(["concurrent.user.js"]);
  });

  it("derives grants from packaged page source as well as declared scripts", async () => {
    const extensionDir = path.join(outputDir, "extension");
    fs.mkdirSync(path.join(extensionDir, "content"), { recursive: true });
    fs.writeFileSync(
      path.join(extensionDir, "manifest.json"),
      JSON.stringify({
        manifest_version: 3,
        name: "Grant scan fixture",
        version: "1.0.0",
        content_scripts: [
          {
            matches: ["https://example.test/*"],
            js: ["content/main.js"],
          },
        ],
        options_page: "options.html",
      }),
    );
    fs.writeFileSync(
      path.join(extensionDir, "content/main.js"),
      "chrome.tabs.create({ url: '/next' });",
    );
    fs.writeFileSync(
      path.join(extensionDir, "options.html"),
      "<!doctype html><script>fetch('/settings.json')</script>",
    );
    const outputFile = path.join(outputDir, "grant-scan.user.js");

    await convertExtension({ inputDir: extensionDir, outputFile });
    const output = fs.readFileSync(outputFile, "utf8");

    expect(output).toContain("// @grant       GM.xmlHttpRequest");
    expect(output).toContain("// @grant       GM.openInTab");
    expect(output).not.toContain("// @grant       GM.setValue");
  });

  it("keeps fallback UI top-frame-only when content scripts need child frames", async () => {
    const extensionDir = path.join(outputDir, "frame-ui-extension");
    fs.mkdirSync(extensionDir, { recursive: true });
    fs.writeFileSync(
      path.join(extensionDir, "manifest.json"),
      JSON.stringify({
        manifest_version: 3,
        name: "Frame UI fixture",
        version: "1.0.0",
        content_scripts: [
          {
            matches: ["https://example.test/*"],
            all_frames: true,
            js: ["content.js"],
          },
        ],
        action: { default_popup: "popup.html" },
        options_page: "options.html",
      }),
    );
    fs.writeFileSync(path.join(extensionDir, "content.js"), "void 0;");
    fs.writeFileSync(path.join(extensionDir, "popup.html"), "<p>Popup</p>");
    fs.writeFileSync(path.join(extensionDir, "options.html"), "<p>Options</p>");
    const outputFile = path.join(outputDir, "frame-ui.user.js");

    await convertExtension({ inputDir: extensionDir, outputFile });
    const output = fs.readFileSync(outputFile, "utf8");

    expect(output).not.toContain("// @noframes");
    expect(output).toContain("if (isTopFrame && OPTIONS_PAGE_PATH)");
    expect(output).toContain("if (isTopFrame && POPUP_PAGE_PATH)");
    expect(output).toContain("if (!_isToUserscriptTopFrame())");
  });

  it("converts extension-root manifest paths and referrer-relative CSS assets", async () => {
    const extensionDir = path.join(outputDir, "root-relative-extension");
    for (const directory of ["js", "css", "assets", "pages"]) {
      fs.mkdirSync(path.join(extensionDir, directory), { recursive: true });
    }
    fs.writeFileSync(
      path.join(extensionDir, "manifest.json"),
      JSON.stringify({
        manifest_version: 3,
        name: "Root-relative fixture",
        version: "1.0.0",
        content_scripts: [
          {
            matches: ["https://example.test/*"],
            js: ["/js/content.js"],
            css: ["/css/content.css"],
          },
        ],
        background: { scripts: ["/js/background.js"] },
        options_page: "/pages/options.html",
        web_accessible_resources: ["/assets/font.ttf"],
      }),
    );
    fs.writeFileSync(
      path.join(extensionDir, "js", "content.js"),
      "globalThis.rootRelativeContent = true;",
    );
    fs.writeFileSync(
      path.join(extensionDir, "js", "background.js"),
      "globalThis.rootRelativeBackground = true;",
    );
    fs.writeFileSync(
      path.join(extensionDir, "css", "content.css"),
      '@font-face { src: url("../assets/font.ttf"); }',
    );
    fs.writeFileSync(path.join(extensionDir, "assets", "font.ttf"), "font");
    fs.writeFileSync(
      path.join(extensionDir, "pages", "options.html"),
      "<p>Root-relative options</p>",
    );
    const outputFile = path.join(outputDir, "root-relative.user.js");

    const result = await convertExtension({
      inputDir: extensionDir,
      outputFile,
    });
    const output = fs.readFileSync(outputFile, "utf8");

    expect(result.stats).toMatchObject({
      jsFiles: 1,
      cssFiles: 1,
      backgroundScripts: 1,
    });
    expect(output).toContain("rootRelativeContent");
    expect(output).toContain("rootRelativeBackground");
    expect(output).toContain("Root-relative options");
    expect(output).toContain("data:font/ttf;base64,");
  });

  it("omits missing exact web-accessible resources with deterministic report evidence", async () => {
    const extensionDir = path.join(outputDir, "missing-war-extension");
    fs.mkdirSync(extensionDir, { recursive: true });
    fs.writeFileSync(
      path.join(extensionDir, "manifest.json"),
      JSON.stringify({
        manifest_version: 3,
        name: "Missing WAR fixture",
        version: "1.0.0",
        content_scripts: [
          {
            matches: ["https://example.test/*"],
            js: ["content.js"],
          },
        ],
        web_accessible_resources: [
          {
            resources: ["z-missing.js", "/a-missing.js", "z-missing.js"],
            matches: ["https://example.test/*"],
          },
        ],
      }),
    );
    fs.writeFileSync(
      path.join(extensionDir, "content.js"),
      "document.documentElement.dataset.missingWarFixture = 'ready';",
    );
    const outputFile = path.join(outputDir, "missing-war.user.js");
    const reportFile = path.join(outputDir, "missing-war.compatibility.json");

    const result = await convertExtension({
      inputDir: extensionDir,
      outputFile,
      compatibilityReportFile: reportFile,
    });
    const finding = result.compatibility.findings.find(
      ({ capability }) => capability === "webAccessibleResources",
    );

    expect(result.success).toBe(true);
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
    expect(JSON.parse(fs.readFileSync(reportFile, "utf8"))).toEqual(
      result.compatibility,
    );
    expect(fs.readFileSync(outputFile, "utf8")).toContain(
      "missing-packaged-resource",
    );
  });

  it("rejects an output/report collision before writing either file", async () => {
    const outputFile = path.join(outputDir, "collision.user.js");

    await expect(
      convertExtension({
        inputDir: path.resolve(__dirname, "../fixtures/basic-extension"),
        outputFile,
        compatibilityReportFile: outputFile,
      }),
    ).rejects.toThrow("Compatibility report path must differ");
    expect(fs.existsSync(outputFile)).toBe(false);
  });
});
