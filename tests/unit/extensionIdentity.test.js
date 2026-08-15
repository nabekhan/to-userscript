const {
  createExtensionIdentity,
  stableSerialize,
} = require("../../src/extensionIdentity");

describe("converted extension identity", () => {
  it("is stable across object-key order", () => {
    const first = { name: "Fixture", version: "1", permissions: ["storage"] };
    const second = {
      permissions: ["storage"],
      version: "1",
      name: "Fixture",
    };

    expect(stableSerialize(first)).toBe(stableSerialize(second));
    expect(createExtensionIdentity(first)).toBe(
      createExtensionIdentity(second),
    );
  });

  it("remains stable across extension releases", () => {
    const first = {
      manifest_version: 3,
      name: "Fixture",
      version: "1.0.0",
      version_name: "First release",
      description: "Before",
      permissions: ["storage"],
      content_scripts: [{ matches: ["https://example.com/*"], js: ["v1.js"] }],
    };
    const second = {
      manifest_version: 3,
      name: "Fixture",
      version: "2.0.0",
      version_name: "Second release",
      description: "After",
      permissions: ["storage", "notifications"],
      content_scripts: [{ matches: ["https://example.com/*"], js: ["v2.js"] }],
    };

    expect(createExtensionIdentity(first)).toBe(
      createExtensionIdentity(second),
    );
  });

  it("uses declared extension identifiers when available", () => {
    const first = createExtensionIdentity({
      name: "Shared Name",
      version: "1",
      key: "publisher-key-one",
    });
    const second = createExtensionIdentity({
      name: "Shared Name",
      version: "1",
      key: "publisher-key-two",
    });

    expect(first).not.toBe(second);
  });

  it("keeps declared identifier namespaces distinct", () => {
    const chromium = createExtensionIdentity({
      name: "Shared Name",
      key: "same-identifier-text",
    });
    const gecko = createExtensionIdentity({
      name: "Shared Name",
      browser_specific_settings: {
        gecko: { id: "same-identifier-text" },
      },
    });

    expect(chromium).not.toBe(gecko);
  });

  it("treats current and legacy Gecko IDs as the same identifier", () => {
    const current = createExtensionIdentity({
      name: "Fixture",
      browser_specific_settings: {
        gecko: { id: "fixture@example.com" },
      },
    });
    const legacy = createExtensionIdentity({
      name: "Fixture",
      applications: { gecko: { id: "fixture@example.com" } },
    });

    expect(current).toBe(legacy);
  });

  it("separates same-name extensions using stable publisher metadata", () => {
    const first = createExtensionIdentity({
      name: "Shared Name",
      author: "First Publisher",
      homepage_url: "https://first.example/extension",
    });
    const second = createExtensionIdentity({
      name: "Shared Name",
      author: "Second Publisher",
      homepage_url: "https://second.example/extension",
    });

    expect(first).not.toBe(second);
  });

  it("does not depend on the selected localization", () => {
    const manifest = {
      name: "__MSG_extensionName__",
      default_locale: "en",
      version: "1",
    };

    expect(createExtensionIdentity(manifest, "English Name")).toBe(
      createExtensionIdentity(manifest, "Nom fran\u00e7ais"),
    );
  });

  it("separates names that sanitize to the same slug", () => {
    const spaced = createExtensionIdentity({ name: "A B", version: "1" });
    const dashed = createExtensionIdentity({ name: "A-B", version: "1" });

    expect(spaced).toMatch(/^a-b-[0-9a-f]{16}$/);
    expect(dashed).toMatch(/^a-b-[0-9a-f]{16}$/);
    expect(spaced).not.toBe(dashed);
  });

  it("uses a nonempty slug for punctuation-only names", () => {
    expect(createExtensionIdentity({ name: "?!", version: "1" })).toMatch(
      /^converted-extension-[0-9a-f]{16}$/,
    );
  });
});
