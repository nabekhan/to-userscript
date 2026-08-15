const fs = require("fs");
const os = require("os");
const path = require("path");
const {
  isContainedPath,
  normalizeExtensionReference,
  resolveContainedFile,
  resolveContainedFileSync,
} = require("../../src/pathSafety");

describe("extension path containment", () => {
  let parent;
  let root;

  beforeEach(() => {
    parent = fs.mkdtempSync(path.join(os.tmpdir(), "to-userscript-path-"));
    root = path.join(parent, "extension");
    fs.mkdirSync(path.join(root, "scripts"), { recursive: true });
    fs.writeFileSync(path.join(root, "scripts", "inside.js"), "inside");
    fs.mkdirSync(path.join(root, "pages", "styles"), { recursive: true });
    fs.mkdirSync(path.join(root, "pages", "assets"), { recursive: true });
    fs.writeFileSync(path.join(root, "pages", "assets", "font.woff2"), "font");
    fs.writeFileSync(path.join(parent, "secret.js"), "secret");
  });

  afterEach(() => {
    fs.rmSync(parent, { recursive: true, force: true });
  });

  it("resolves a normal extension file", async () => {
    expect(await resolveContainedFile(root, "scripts/inside.js")).toBe(
      fs.realpathSync(path.join(root, "scripts", "inside.js")),
    );
    expect(resolveContainedFileSync(root, "scripts/inside.js")).toBe(
      fs.realpathSync(path.join(root, "scripts", "inside.js")),
    );
  });

  it.each([
    "../secret.js",
    "..\\secret.js",
    "/etc/passwd",
    "C:\\secret.js",
    "//host/share.js",
  ])("rejects unsafe path %s", async (reference) => {
    await expect(resolveContainedFile(root, reference)).rejects.toMatchObject({
      code: "ERR_UNSAFE_EXTENSION_PATH",
    });
  });

  it("rejects symlinks that leave the extension", async () => {
    fs.symlinkSync(
      path.join(parent, "secret.js"),
      path.join(root, "linked.js"),
    );
    await expect(resolveContainedFile(root, "linked.js")).rejects.toMatchObject(
      {
        code: "ERR_UNSAFE_EXTENSION_PATH",
      },
    );
    expect(() => resolveContainedFileSync(root, "linked.js")).toThrow(
      /symbolic link/,
    );
  });

  it("supports extension-root-relative asset references without treating them as OS paths", async () => {
    await expect(
      resolveContainedFile(root, "/scripts/inside.js", { rootRelative: true }),
    ).resolves.toBe(fs.realpathSync(path.join(root, "scripts", "inside.js")));
  });

  it("normalizes relative references only after joining the referrer directory", async () => {
    await expect(
      resolveContainedFile(root, "../assets/font.woff2", {
        baseDir: path.join(root, "pages", "styles"),
      }),
    ).resolves.toBe(
      fs.realpathSync(path.join(root, "pages", "assets", "font.woff2")),
    );
    await expect(
      resolveContainedFile(root, "../../../secret.js", {
        baseDir: path.join(root, "pages", "styles"),
      }),
    ).rejects.toMatchObject({ code: "ERR_UNSAFE_EXTENSION_PATH" });
  });

  it.each([
    "//scripts/inside.js",
    "///scripts/inside.js",
    "https://example.test/inside.js",
    "file:///etc/passwd",
    "C:/secret.js",
    "scripts\\inside.js",
    "scripts//inside.js",
    "scripts/inside.js/",
  ])(
    "rejects ambiguous or external root-relative reference %s",
    async (reference) => {
      await expect(
        resolveContainedFile(root, reference, { rootRelative: true }),
      ).rejects.toMatchObject({ code: "ERR_UNSAFE_EXTENSION_PATH" });
    },
  );

  it("uses component-aware containment", () => {
    expect(isContainedPath("/tmp/ext", "/tmp/ext/file.js")).toBe(true);
    expect(isContainedPath("/tmp/ext", "/tmp/ext-evil/file.js")).toBe(false);
  });

  it("rejects ambiguous separators and does not normalize traversal into safety", () => {
    expect(() => normalizeExtensionReference("scripts\\inside.js")).toThrow(
      /backslash/,
    );
    expect(() => normalizeExtensionReference("a/../../secret.js")).toThrow(
      /outside/,
    );
  });
});
