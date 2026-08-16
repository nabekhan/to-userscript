const fs = require("fs");
const os = require("os");
const path = require("path");
const { AssetGenerator } = require("../../src/assetsGenerator");

describe("AssetGenerator path safety", () => {
  let parent;
  let root;
  let generator;

  beforeEach(() => {
    parent = fs.mkdtempSync(path.join(os.tmpdir(), "to-userscript-assets-"));
    root = path.join(parent, "extension");
    fs.mkdirSync(path.join(root, "pages", "images"), { recursive: true });
    fs.writeFileSync(path.join(root, "pages", "index.html"), "<p>page</p>");
    fs.writeFileSync(path.join(root, "pages", "images", "logo.png"), "logo");
    fs.writeFileSync(path.join(root, "root.png"), "root");
    fs.mkdirSync(path.join(root, "assets", "fonts"), { recursive: true });
    fs.writeFileSync(
      path.join(root, "assets", "fonts", "OpenSans-Regular.ttf"),
      "font",
    );
    fs.writeFileSync(path.join(parent, "secret.txt"), "secret");
    generator = new AssetGenerator(root, (value) => value);
  });

  afterEach(() => {
    fs.rmSync(parent, { recursive: true, force: true });
  });

  it("resolves relative, root-relative, and percent-encoded local assets", async () => {
    const pageDir = path.join(root, "pages");
    await expect(
      generator.validateAssetPath("images/logo.png?v=1#icon", pageDir),
    ).resolves.toBe(fs.realpathSync(path.join(pageDir, "images", "logo.png")));
    await expect(
      generator.validateAssetPath("/root.png", pageDir),
    ).resolves.toBe(fs.realpathSync(path.join(root, "root.png")));
    await expect(
      generator.validateAssetPath("images%2Flogo.png", pageDir),
    ).resolves.toBe(fs.realpathSync(path.join(pageDir, "images", "logo.png")));
  });

  it.each([
    "../../secret.txt",
    "..\\..\\secret.txt",
    "%2e%2e/%2e%2e/secret.txt",
  ])("rejects traversal reference %s", async (reference) => {
    await expect(
      generator.validateAssetPath(reference, path.join(root, "pages")),
    ).rejects.toMatchObject({ code: "ERR_UNSAFE_EXTENSION_PATH" });
  });

  it("rejects a symlinked asset outside the extension", async () => {
    fs.symlinkSync(
      path.join(parent, "secret.txt"),
      path.join(root, "linked.txt"),
    );
    await expect(
      generator.validateAssetPath("/linked.txt", path.join(root, "pages")),
    ).rejects.toMatchObject({ code: "ERR_UNSAFE_EXTENSION_PATH" });
  });

  it("resolves nested CSS parent references relative to the stylesheet", async () => {
    const cssPath = path.join(root, "pages", "style.css");
    const css =
      '@font-face { src: url("../assets/fonts/OpenSans-Regular.ttf"); }';
    fs.writeFileSync(cssPath, css);

    await expect(
      generator.processAssetRecursively(css, cssPath, "CSS"),
    ).resolves.toMatch(/data:font\/ttf;base64,/);
  });

  it("normalizes leading-slash manifest page and resource paths", async () => {
    await expect(
      generator.processHtmlPage(
        { options_page: "/pages/index.html" },
        "options",
      ),
    ).resolves.toEqual({ optionsPagePath: "pages/index.html" });

    await generator.processWebAccessibleResources({
      web_accessible_resources: ["/root.png"],
    });
    expect(generator.assetsMap["root.png"]).toBeTruthy();
  });

  it("rejects an exact web-accessible-resource path outside the extension", async () => {
    await expect(
      generator.findFilesForPattern("../secret.txt"),
    ).rejects.toMatchObject({ code: "ERR_UNSAFE_EXTENSION_PATH" });
  });

  it("fails conversion of an unsafe popup page without reading it", async () => {
    await expect(
      generator.processHtmlPage(
        { action: { default_popup: "../secret.txt" } },
        "popup",
      ),
    ).rejects.toThrow("Error processing popup page");
    expect(generator.assetsMap).toEqual({});
  });

  it("extracts and replaces quoted and unquoted HTML asset references", () => {
    const html =
      '<base href="./"><a href="next.html">Next</a><script src="quoted.js"></script><img src=unquoted.png srcset="small.png 1x, large.png 2x"><video poster=poster.jpg></video><link href=theme.css>';

    expect(generator.extractAssetPaths(html, "HTML")).toEqual([
      "quoted.js",
      "unquoted.png",
      "small.png",
      "large.png",
      "poster.jpg",
      "theme.css",
    ]);
    const replaced = generator.replaceAssetReferences(
      html,
      "unquoted.png",
      "data:image/png;base64,bG9nbw==",
      "BINARY",
    );
    expect(replaced).toContain('src="data:image/png;base64,bG9nbw=="');
    expect(replaced).toContain('<base href="./">');
    expect(replaced).toContain('<a href="next.html">');
  });

  it("reuses fully processed nested content and still exposes declared resources", async () => {
    const cssPath = path.join(root, "shared.css");
    fs.writeFileSync(cssPath, '.icon { background: url("root.png"); }');

    const source = fs.readFileSync(cssPath, "utf8");
    const first = await generator.processAssetRecursively(
      source,
      cssPath,
      "CSS",
    );
    const second = await generator.processAssetRecursively(
      source,
      cssPath,
      "CSS",
    );

    expect(first).toContain("data:image/png;base64,");
    expect(second).toBe(first);

    await generator.processWebAccessibleResources({
      web_accessible_resources: ["shared.css"],
    });
    expect(generator.assetsMap["shared.css"]).toBe(first);
  });

  it("omits safe missing exact web-accessible resources deterministically", async () => {
    await expect(
      generator.processWebAccessibleResources({
        web_accessible_resources: [
          "z-missing.png",
          "/a-missing.png",
          "z-missing.png",
        ],
      }),
    ).resolves.toBeUndefined();

    expect(generator.assetsMap).toEqual({});
    expect(generator.missingWebAccessibleResources).toEqual([
      "a-missing.png",
      "z-missing.png",
    ]);
  });

  it("keeps non-file exact web-accessible resources fatal", async () => {
    await expect(
      generator.processWebAccessibleResources({
        web_accessible_resources: ["assets"],
      }),
    ).rejects.toThrow(/not a file/);
  });

  it("keeps missing paths through an escaping symlink fatal", async () => {
    const outside = path.join(parent, "outside");
    fs.mkdirSync(outside);
    fs.symlinkSync(outside, path.join(root, "outside-link"));

    await expect(
      generator.processWebAccessibleResources({
        web_accessible_resources: ["outside-link/missing.png"],
      }),
    ).rejects.toThrow(/escapes through a symbolic link/);
  });
});
