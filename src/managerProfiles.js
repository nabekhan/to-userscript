const MANAGER_PROFILES = Object.freeze({
  quoid: Object.freeze({
    id: "quoid",
    label: "Quoid Userscripts 4.8",
    emitsNamespace: false,
    emitsConnect: false,
    grants: Object.freeze([
      "GM.setValue",
      "GM.getValue",
      "GM.listValues",
      "GM.deleteValue",
      "GM.addStyle",
      "GM.xmlHttpRequest",
      "GM.openInTab",
    ]),
  }),
});

const STORAGE_GRANTS = Object.freeze([
  "GM.setValue",
  "GM.getValue",
  "GM.listValues",
  "GM.deleteValue",
]);

const STORAGE_METHOD_GRANTS = Object.freeze({
  get: Object.freeze(["GM.getValue", "GM.listValues"]),
  // storage.set reads the previous values before writing so it can produce
  // storage.onChanged records.
  set: Object.freeze(["GM.setValue", "GM.getValue", "GM.listValues"]),
  // storage.remove and storage.clear likewise read the previous values before
  // deleting them.
  remove: Object.freeze(["GM.getValue", "GM.listValues", "GM.deleteValue"]),
  clear: Object.freeze(["GM.getValue", "GM.listValues", "GM.deleteValue"]),
});

function* sourceTextValues(value, seen = new Set()) {
  if (typeof value === "string") {
    yield value;
    return;
  }
  if (!value || typeof value !== "object" || seen.has(value)) return;
  seen.add(value);

  if (value instanceof Map) {
    for (const child of value.values()) yield* sourceTextValues(child, seen);
    return;
  }
  if (Array.isArray(value)) {
    for (const child of value) yield* sourceTextValues(child, seen);
    return;
  }
  for (const child of Object.values(value)) {
    yield* sourceTextValues(child, seen);
  }
}

function addGrants(required, grants) {
  for (const grant of grants) required.add(grant);
}

function analyzeDirectGmUsage(source, profile, required) {
  let unmatchedSource = source;
  for (const grant of profile.grants) {
    const method = grant.slice("GM.".length);
    const methodPattern = new RegExp(
      `\\bGM\\s*(?:(?:\\.|\\?\\.)\\s*${method}\\b|(?:\\?\\.)?\\s*\\[\\s*["']${method}["']\\s*\\])`,
      "g",
    );
    if (methodPattern.test(source)) required.add(grant);
    unmatchedSource = unmatchedSource.replace(methodPattern, "");
  }

  // A computed lookup or alias can select any supported GM method at runtime.
  // Grant the known Quoid surface rather than silently breaking that code.
  if (
    /\bGM\s*\[/.test(unmatchedSource) ||
    /(?:=|\breturn)\s*GM\b/.test(unmatchedSource)
  ) {
    addGrants(required, profile.grants);
  }
}

function analyzeStorageUsage(source, manifest, required) {
  const storageRoot =
    "\\b(?:chrome|browser)\\s*(?:(?:\\.|\\?\\.)\\s*storage\\b|(?:\\?\\.)?\\s*\\[\\s*[\"']storage[\"']\\s*\\])";
  const staticProperty =
    "(?:(?:\\.|\\?\\.)\\s*([A-Za-z_$][\\w$]*)|(?:\\?\\.)?\\s*\\[\\s*[\"']([^\"']+)[\"']\\s*\\])";
  const staticChainPattern = new RegExp(
    `${storageRoot}\\s*${staticProperty}\\s*${staticProperty}`,
    "gi",
  );

  let unmatchedSource = source.replace(
    staticChainPattern,
    (match, dottedArea, bracketArea, dottedMethod, bracketMethod) => {
      const area = String(dottedArea || bracketArea || "").toLowerCase();
      const method = String(dottedMethod || bracketMethod || "").toLowerCase();
      if (
        (area === "local" || area === "sync") &&
        STORAGE_METHOD_GRANTS[method]
      ) {
        addGrants(required, STORAGE_METHOD_GRANTS[method]);
      }
      return " ".repeat(match.length);
    },
  );

  // storage.onChanged is implemented in-page and does not touch GM storage.
  unmatchedSource = unmatchedSource.replace(
    new RegExp(`${storageRoot}\\s*${staticProperty}`, "gi"),
    (match, dottedProperty, bracketProperty) => {
      const property = String(
        dottedProperty || bracketProperty || "",
      ).toLowerCase();
      if (["onchanged", "session", "managed"].includes(property)) {
        return " ".repeat(match.length);
      }
      return match;
    },
  );

  // Keeping or aliasing storage.local/storage.sync, or using a computed area
  // or method, prevents reliable operation-level inference. The generated
  // adapter may then call any of its four storage primitives.
  if (new RegExp(storageRoot, "i").test(unmatchedSource)) {
    addGrants(required, STORAGE_GRANTS);
    return;
  }

  const permissions = [
    ...(manifest?.permissions || []),
    ...(manifest?.optional_permissions || []),
  ];
  const declaresStorage = permissions.some((permission) =>
    ["storage", "unlimitedstorage"].includes(String(permission).toLowerCase()),
  );
  if (
    declaresStorage &&
    (/\b(?:chrome|browser)\s*\[\s*(?!["'])/.test(source) ||
      /(?:=|\breturn)\s*(?:chrome|browser)\b/.test(source))
  ) {
    addGrants(required, STORAGE_GRANTS);
  }
}

function analyzeFetchAndTabsUsage(source, required) {
  if (
    /(?:^|[^\w$.])fetch\s*(?:\?\.)?\s*\(/m.test(source) ||
    /\b(?:window|globalThis|self)\s*(?:(?:\.|\?\.)\s*fetch\b|(?:\?\.)?\s*\[\s*["']fetch["']\s*\])/.test(
      source,
    ) ||
    /(?:=|\breturn)\s*fetch\b/.test(source)
  ) {
    required.add("GM.xmlHttpRequest");
  }

  const tabsCreatePattern =
    /\b(?:chrome|browser)\s*(?:(?:\.|\?\.)\s*tabs\b|(?:\?\.)?\s*\[\s*["']tabs["']\s*\])\s*(?:(?:\.|\?\.)\s*create\b|(?:\?\.)?\s*\[\s*["']create["']\s*\])/;
  if (tabsCreatePattern.test(source)) required.add("GM.openInTab");
}

/**
 * Infer only the modern Quoid GM.* capabilities needed by extension source.
 *
 * This is intentionally a static, conservative heuristic rather than a JS
 * evaluator. Direct calls are minimized precisely; aliases/computed storage
 * access receive the complete generated storage-adapter grant group. Truly
 * opaque runtime code (for example eval of downloaded source) cannot be
 * inferred and remains a compatibility-analysis concern.
 */
function deriveRequiredGmGrants(
  manifest = {},
  sources = {},
  managerProfile = "quoid",
) {
  const profile = getManagerProfile(managerProfile);
  const required = new Set();

  if (
    Array.isArray(manifest?.content_scripts) &&
    manifest.content_scripts.some(
      (registration) =>
        Array.isArray(registration?.css) && registration.css.length > 0,
    )
  ) {
    required.add("GM.addStyle");
  }

  for (const source of sourceTextValues(sources)) {
    analyzeDirectGmUsage(source, profile, required);
    analyzeStorageUsage(source, manifest, required);
    analyzeFetchAndTabsUsage(source, required);
  }

  return profile.grants.filter((grant) => required.has(grant));
}

function getManagerProfile(profile = "quoid") {
  const normalized = String(profile || "quoid").toLowerCase();
  const result = MANAGER_PROFILES[normalized];
  if (!result) {
    throw new Error(
      `Unknown userscript manager profile: ${profile}. Expected one of: ${Object.keys(
        MANAGER_PROFILES,
      ).join(", ")}`,
    );
  }
  return result;
}

module.exports = {
  MANAGER_PROFILES,
  deriveRequiredGmGrants,
  getManagerProfile,
};
