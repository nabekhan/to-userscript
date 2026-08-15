const {
  MANAGER_PROFILES,
  deriveRequiredGmGrants,
  getManagerProfile,
} = require("../../src/managerProfiles");
const { getRequiredGmGrants } = require("../../src/abstractionLayer");

describe("userscript manager profiles", () => {
  it("uses the strict Quoid profile by default", () => {
    expect(Object.keys(MANAGER_PROFILES)).toEqual(["quoid"]);
    expect(getManagerProfile()).toBe(MANAGER_PROFILES.quoid);
    expect(MANAGER_PROFILES.quoid.grants).toEqual([
      "GM.setValue",
      "GM.getValue",
      "GM.listValues",
      "GM.deleteValue",
      "GM.addStyle",
      "GM.xmlHttpRequest",
      "GM.openInTab",
    ]);
    expect(getRequiredGmGrants()).toEqual([]);
  });

  it.each([
    ["chrome.storage.local.get('key')", ["GM.getValue", "GM.listValues"]],
    [
      "browser.storage.sync.set({ key: 1 })",
      ["GM.setValue", "GM.getValue", "GM.listValues"],
    ],
    [
      "chrome.storage.local.remove('key')",
      ["GM.getValue", "GM.listValues", "GM.deleteValue"],
    ],
    [
      "browser.storage.sync.clear()",
      ["GM.getValue", "GM.listValues", "GM.deleteValue"],
    ],
    ["chrome.storage.onChanged.addListener(listener)", []],
    [
      "browser?.storage?.local?.set?.({ key: 1 })",
      ["GM.setValue", "GM.getValue", "GM.listValues"],
    ],
  ])("minimizes direct storage use in %s", (source, expected) => {
    expect(deriveRequiredGmGrants({}, { "content.js": source })).toEqual(
      expected,
    );
  });

  it("uses the complete storage adapter group for aliases and computed access", () => {
    const storageGrants = [
      "GM.setValue",
      "GM.getValue",
      "GM.listValues",
      "GM.deleteValue",
    ];
    expect(
      deriveRequiredGmGrants(
        {},
        {
          "alias.js": "const local = browser.storage.local; local.get('key')",
        },
      ),
    ).toEqual(storageGrants);
    expect(
      deriveRequiredGmGrants(
        { permissions: ["storage"] },
        { "dynamic.js": "const api = browser; api[area][method](value)" },
      ),
    ).toEqual(storageGrants);
  });

  it("derives network, tab, and direct modern GM grants in profile order", () => {
    expect(
      deriveRequiredGmGrants({}, [
        "const request = fetch; request('/data.json')",
        "chrome?.tabs?.create?.({ url: '/next' })",
        "GM.deleteValue('legacy-key')",
      ]),
    ).toEqual(["GM.deleteValue", "GM.xmlHttpRequest", "GM.openInTab"]);
  });

  it("does not grant APIs for a stale storage permission without API use", () => {
    expect(
      deriveRequiredGmGrants(
        { permissions: ["storage"] },
        {
          "content.js":
            "document.documentElement.dataset.ready = 'yes'; client.fetch()",
        },
      ),
    ).toEqual([]);
  });

  it("grants GM.addStyle only for declared content-script CSS", () => {
    expect(
      deriveRequiredGmGrants({
        content_scripts: [
          { matches: ["https://example.test/*"], css: ["style.css"] },
        ],
      }),
    ).toEqual(["GM.addStyle"]);
    expect(deriveRequiredGmGrants({ content_scripts: [] })).toEqual([]);
  });

  it("rejects unknown profiles", () => {
    expect(() => getManagerProfile("wblock")).toThrow(
      /Unknown userscript manager/,
    );
  });

  it("exposes immutable profile records", () => {
    expect(Object.isFrozen(MANAGER_PROFILES)).toBe(true);
    expect(Object.isFrozen(MANAGER_PROFILES.quoid.grants)).toBe(true);
  });
});
