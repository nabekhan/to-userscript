const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { getAvailableLocales, getLocale } = require("../../src/locales");

describe("locale path containment", () => {
  let parent;
  let extensionRoot;
  let manifestPath;

  beforeEach(async () => {
    parent = await fs.mkdtemp(path.join(os.tmpdir(), "to-userscript-locales-"));
    extensionRoot = path.join(parent, "extension");
    manifestPath = path.join(extensionRoot, "manifest.json");
    await fs.mkdir(extensionRoot);
    await fs.writeFile(manifestPath, "{}", "utf8");
  });

  afterEach(async () => {
    await fs.rm(parent, { recursive: true, force: true });
  });

  async function writeMessages(locale, message, root = extensionRoot) {
    const localeDir = path.join(root, "_locales", locale);
    await fs.mkdir(localeDir, { recursive: true });
    await fs.writeFile(
      path.join(localeDir, "messages.json"),
      JSON.stringify({ name: { message } }),
      "utf8",
    );
  }

  it("loads a contained locale file", async () => {
    await writeMessages("en", "Contained");

    const locale = await getLocale({ default_locale: "en" }, manifestPath);

    expect(locale("__MSG_name__")).toBe("Contained");
    expect(locale.__locale).toBe("en");
    await expect(getAvailableLocales(manifestPath)).resolves.toEqual(["en"]);
  });

  it("does not let a traversing default_locale read outside the extension", async () => {
    await fs.mkdir(path.join(extensionRoot, "_locales"));
    await writeMessages("outside", "Escaped", parent);

    const locale = await getLocale(
      { default_locale: "../../outside" },
      manifestPath,
    );

    expect(locale("__MSG_name__")).toBe("__MSG_name__");
    expect(locale.__data).toBeNull();
  });

  it("rejects a traversing preferred locale and uses the safe default", async () => {
    await writeMessages("en", "Safe default");
    await writeMessages("outside", "Escaped", parent);

    const locale = await getLocale(
      { default_locale: "en" },
      manifestPath,
      "../../outside",
    );

    expect(locale("__MSG_name__")).toBe("Safe default");
    expect(locale.__locale).toBe("en");
  });

  it.each(["en/other", "en\\other", "en\u0001other", ".", ".."])(
    "rejects unsafe default locale name %j",
    async (defaultLocale) => {
      await writeMessages("en", "Safe");

      const locale = await getLocale(
        { default_locale: defaultLocale },
        manifestPath,
      );

      expect(locale("__MSG_name__")).toBe("__MSG_name__");
      expect(locale.__data).toBeNull();
    },
  );

  it.each(["en/other", "en\\other", "en\u0001other", ".", ".."])(
    "rejects unsafe preferred locale name %j before falling back",
    async (preferredLocale) => {
      await writeMessages("en", "Safe default");

      const locale = await getLocale(
        { default_locale: "en" },
        manifestPath,
        preferredLocale,
      );

      expect(locale("__MSG_name__")).toBe("Safe default");
      expect(locale.__locale).toBe("en");
    },
  );

  it("rejects a messages.json symlink that leaves the extension", async () => {
    const localeDir = path.join(extensionRoot, "_locales", "en");
    const outsideMessages = path.join(parent, "outside-messages.json");
    await fs.mkdir(localeDir, { recursive: true });
    await fs.writeFile(
      outsideMessages,
      JSON.stringify({ name: { message: "Escaped" } }),
      "utf8",
    );
    await fs.symlink(outsideMessages, path.join(localeDir, "messages.json"));

    const locale = await getLocale({ default_locale: "en" }, manifestPath);

    expect(locale("__MSG_name__")).toBe("__MSG_name__");
    await expect(getAvailableLocales(manifestPath)).resolves.toEqual([]);
  });

  it("rejects a locale-directory symlink that leaves the extension", async () => {
    const localesDir = path.join(extensionRoot, "_locales");
    const outsideLocale = path.join(parent, "outside-locale");
    await fs.mkdir(localesDir);
    await fs.mkdir(outsideLocale);
    await fs.writeFile(
      path.join(outsideLocale, "messages.json"),
      JSON.stringify({ name: { message: "Escaped" } }),
      "utf8",
    );
    await fs.symlink(outsideLocale, path.join(localesDir, "en"), "dir");

    const locale = await getLocale({ default_locale: "en" }, manifestPath);

    expect(locale("__MSG_name__")).toBe("__MSG_name__");
    await expect(getAvailableLocales(manifestPath)).resolves.toEqual([]);
  });

  it("rejects an _locales symlink that leaves the extension", async () => {
    const outsideLocales = path.join(parent, "outside-locales");
    await writeMessages("en", "Escaped", outsideLocales);
    await fs.symlink(
      path.join(outsideLocales, "_locales"),
      path.join(extensionRoot, "_locales"),
      "dir",
    );

    const locale = await getLocale({ default_locale: "en" }, manifestPath);

    expect(locale("__MSG_name__")).toBe("__MSG_name__");
    await expect(getAvailableLocales(manifestPath)).resolves.toEqual([]);
  });

  it("omits locale directories with separators or control characters", async () => {
    await writeMessages("en", "English");
    await writeMessages("bad\\locale", "Backslash");
    await writeMessages("bad\u0001locale", "Control");

    await expect(getAvailableLocales(manifestPath)).resolves.toEqual(["en"]);
  });
});
