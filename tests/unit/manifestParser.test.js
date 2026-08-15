const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { parseManifest } = require("../../src/manifestParser");

async function writeFixture(manifest, locales = {}) {
  const root = await fs.mkdtemp(
    path.join(os.tmpdir(), "to-userscript-manifest-"),
  );
  await fs.writeFile(
    path.join(root, "manifest.json"),
    JSON.stringify(manifest),
    "utf8",
  );
  for (const [locale, messages] of Object.entries(locales)) {
    const localeDir = path.join(root, "_locales", locale);
    await fs.mkdir(localeDir, { recursive: true });
    await fs.writeFile(
      path.join(localeDir, "messages.json"),
      JSON.stringify(messages),
      "utf8",
    );
  }
  return root;
}

describe("parseManifest", () => {
  it("rejects a manifest symlink that escapes the extension root", async () => {
    const parent = await fs.mkdtemp(
      path.join(os.tmpdir(), "to-userscript-manifest-link-"),
    );
    const extensionRoot = path.join(parent, "extension");
    const outsideManifest = path.join(parent, "outside.json");

    try {
      await fs.mkdir(extensionRoot);
      await fs.writeFile(
        outsideManifest,
        JSON.stringify({ name: "Outside", version: "1.0.0" }),
        "utf8",
      );
      await fs.symlink(
        outsideManifest,
        path.join(extensionRoot, "manifest.json"),
      );

      await expect(
        parseManifest(path.join(extensionRoot, "manifest.json")),
      ).resolves.toBeNull();
    } finally {
      await fs.rm(parent, { recursive: true, force: true });
    }
  });

  it("rejects manifest.json when it is not a regular file", async () => {
    const root = await fs.mkdtemp(
      path.join(os.tmpdir(), "to-userscript-manifest-directory-"),
    );

    try {
      await fs.mkdir(path.join(root, "manifest.json"));
      await expect(
        parseManifest(path.join(root, "manifest.json")),
      ).resolves.toBeNull();
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });

  it("preserves MV3 fields while normalizing conversion paths", async () => {
    const root = await writeFixture({
      manifest_version: 3,
      name: "Fixture",
      version: "2.0.0",
      host_permissions: ["https://api.example/*"],
      optional_host_permissions: ["https://optional.example/*"],
      commands: { toggle: { suggested_key: { default: "Alt+T" } } },
      externally_connectable: { matches: ["https://app.example/*"] },
      content_scripts: [
        {
          matches: ["https://example.com/*"],
          exclude_matches: ["https://example.com/private/*"],
          include_globs: ["*allowed*"],
          all_frames: true,
          world: "MAIN",
          js: ["/scripts/one.js"],
          css: ["/styles/one.css"],
        },
      ],
    });

    const result = await parseManifest(path.join(root, "manifest.json"));

    expect(result.parsedManifest.host_permissions).toEqual([
      "https://api.example/*",
    ]);
    expect(result.parsedManifest.optional_host_permissions).toEqual([
      "https://optional.example/*",
    ]);
    expect(result.parsedManifest.commands.toggle).toBeDefined();
    expect(result.parsedManifest.externally_connectable).toEqual({
      matches: ["https://app.example/*"],
    });
    expect(result.parsedManifest.content_scripts[0]).toMatchObject({
      exclude_matches: ["https://example.com/private/*"],
      include_globs: ["*allowed*"],
      all_frames: true,
      world: "MAIN",
      js: ["scripts/one.js"],
      css: ["styles/one.css"],
    });
  });

  it("uses and reports the actual fallback locale", async () => {
    const root = await writeFixture(
      {
        manifest_version: 3,
        default_locale: "en",
        name: "__MSG_name__",
        description: "__MSG_description__",
        version: "1.0.0",
      },
      {
        en: {
          name: { message: "Localized name" },
          description: { message: "Localized description" },
        },
      },
    );

    const result = await parseManifest(path.join(root, "manifest.json"), "fr");

    expect(result.parsedManifest.name).toBe("Localized name");
    expect(result.parsedManifest.description).toBe("Localized description");
    expect(result.locale.__locale).toBe("en");
  });
});
