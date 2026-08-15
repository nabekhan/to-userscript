const {
  generateMetadata,
  permissionToConnect,
} = require("../../src/metadataGenerator");

function manifest(overrides = {}) {
  return {
    name: "Fixture Extension",
    version: "1.2.3",
    description: "Fixture description",
    _id: "fixture-extension",
    permissions: [],
    optional_permissions: [],
    host_permissions: [],
    optional_host_permissions: [],
    content_scripts: [],
    icons: {},
    ...overrides,
  };
}

describe("generateMetadata", () => {
  it("emits Quoid-supported metadata and omits unsupported metadata", () => {
    const output = generateMetadata(
      manifest({
        host_permissions: ["https://api.example.com/*", "<all_urls>"],
        content_scripts: [
          {
            matches: ["https://*.example.com/*"],
            exclude_matches: ["https://private.example.com/*"],
            run_at: "document_start",
          },
        ],
      }),
      ["GM.getValue", "GM.setValue"],
    );

    expect(output).toContain("// @match       https://*.example.com/*");
    expect(output).not.toContain("@exclude-match");
    expect(output).not.toContain("@connect");
    expect(output).not.toContain("@namespace");
    expect(output).toContain("// @grant       GM.getValue");
    expect(output).toContain("// @run-at      document-start");
    expect(output).toContain("// @inject-into content");
    expect(output).toContain("// @noframes");
  });

  it("does not globally disable frames when any registration needs them", () => {
    const output = generateMetadata(
      manifest({
        content_scripts: [
          { matches: ["https://example.com/*"], all_frames: false },
          { matches: ["https://frames.example.com/*"], all_frames: true },
        ],
      }),
    );

    expect(output).not.toContain("@noframes");
    expect(output).toContain("// @grant       none");
  });

  it("keeps the no-content fallback out of child frames", () => {
    const output = generateMetadata(
      manifest({
        options_page: "options.html",
      }),
    );

    expect(output).toContain("// @match       *://*/*");
    expect(output).toContain("// @noframes");
  });

  it("prevents metadata-line injection and no longer installs a Trusted Types policy", () => {
    const output = generateMetadata(
      manifest({
        name: "Safe\n// @match *://evil.example/*",
        content_scripts: [
          { matches: ["https://safe.example/*\n// @grant GM.fakeInjected"] },
        ],
      }),
    );

    expect(output).toContain(
      "// @name        Safe // @match *://evil.example/*",
    );
    expect(output).toContain(
      "// @match       https://safe.example/* // @grant GM.fakeInjected",
    );
    expect(output).not.toMatch(/^\/\/ @grant GM\.fakeInjected$/m);
    expect(output).not.toContain("trustedTypes");
    expect(output).not.toContain("createPolicy");
  });
});

describe("permissionToConnect", () => {
  it.each([
    ["<all_urls>", "*"],
    ["https://api.example.com/*", "api.example.com"],
    ["*://*.example.com/*", "*.example.com"],
    ["storage", null],
  ])("maps %s to %s", (permission, expected) => {
    expect(permissionToConnect(permission)).toBe(expected);
  });
});
