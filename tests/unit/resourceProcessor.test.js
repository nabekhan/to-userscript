const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {
  readBackgroundScripts,
  readScriptsAndStyles,
} = require("../../src/resourceProcessor");

describe("extension resource processing", () => {
  let root;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "to-userscript-resources-"));
    fs.writeFileSync(
      path.join(root, "present.js"),
      "globalThis.present = true;",
    );
    fs.mkdirSync(path.join(root, "js"));
    fs.mkdirSync(path.join(root, "css"));
    fs.writeFileSync(
      path.join(root, "js", "vapi.js"),
      "globalThis.vapi = true;",
    );
    fs.writeFileSync(
      path.join(root, "css", "vapi.css"),
      ".vapi { color: red; }",
    );
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("fails instead of silently replacing a missing content script", async () => {
    await expect(
      readScriptsAndStyles(root, [
        {
          matches: ["https://example.test/*"],
          js: ["present.js", "missing.js"],
        },
      ]),
    ).rejects.toThrow(/required content-script resources[\s\S]*missing\.js/);
  });

  it("preserves scripts whose basenames were formerly replaced", async () => {
    const source = "globalThis.customPolyfillWasPreserved = true;";
    fs.writeFileSync(path.join(root, "browser-polyfill.js"), source);

    await expect(
      readScriptsAndStyles(root, [
        {
          matches: ["https://example.test/*"],
          js: ["browser-polyfill.js"],
        },
      ]),
    ).resolves.toMatchObject({
      jsContents: { "browser-polyfill.js": source },
    });
  });

  it("does not fabricate a missing formerly-replaced script", async () => {
    await expect(
      readScriptsAndStyles(root, [
        { matches: ["https://example.test/*"], js: ["ExtPay.js"] },
      ]),
    ).rejects.toThrow(/required content-script resources[\s\S]*ExtPay\.js/);
  });

  it("fails instead of silently replacing a missing background script", async () => {
    await expect(
      readBackgroundScripts(root, ["present.js", "missing.js"]),
    ).rejects.toThrow(/required background scripts[\s\S]*missing\.js/);
  });

  it("loads leading-slash manifest JS, CSS, and background paths from the extension root", async () => {
    await expect(
      readScriptsAndStyles(root, [
        {
          matches: ["https://example.test/*"],
          js: ["/js/vapi.js"],
          css: ["/css/vapi.css"],
        },
      ]),
    ).resolves.toEqual({
      jsContents: { "js/vapi.js": "globalThis.vapi = true;" },
      cssContents: { "css/vapi.css": ".vapi { color: red; }" },
    });
    await expect(readBackgroundScripts(root, ["/js/vapi.js"])).resolves.toEqual(
      { "js/vapi.js": "globalThis.vapi = true;" },
    );
  });

  it.each([
    "//host/vapi.js",
    "https://example.test/vapi.js",
    "file:///etc/passwd",
    "C:/secret.js",
    "js\\vapi.js",
  ])("rejects unsafe manifest resource path %s", async (resourcePath) => {
    await expect(
      readScriptsAndStyles(root, [
        { matches: ["https://example.test/*"], js: [resourcePath] },
      ]),
    ).rejects.toMatchObject({ code: "ERR_UNSAFE_EXTENSION_PATH" });
  });

  it("rejects traversal before reading a content script", async () => {
    await expect(
      readScriptsAndStyles(root, [
        { matches: ["https://example.test/*"], js: ["../outside.js"] },
      ]),
    ).rejects.toMatchObject({ code: "ERR_UNSAFE_EXTENSION_PATH" });
  });
});
