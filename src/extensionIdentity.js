function stableSerialize(value) {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map(stableSerialize).join(",")}]`;
  }
  return `{${Object.keys(value)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${stableSerialize(value[key])}`)
    .join(",")}}`;
}

function fingerprint(value) {
  const source = stableSerialize(value);
  let left = 0x811c9dc5;
  let right = 0x9e3779b9;
  for (let index = 0; index < source.length; index += 1) {
    const code = source.charCodeAt(index);
    left = Math.imul(left ^ code, 0x01000193) >>> 0;
    right = Math.imul(right ^ code, 0x85ebca6b) >>> 0;
    right = ((right << 13) | (right >>> 19)) >>> 0;
  }
  return `${left.toString(16).padStart(8, "0")}${right
    .toString(16)
    .padStart(8, "0")}`;
}

function nonemptyString(value) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed || null;
}

function firstNonemptyString(...values) {
  for (const value of values) {
    const normalized = nonemptyString(value);
    if (normalized) return normalized;
  }
  return null;
}

function createIdentitySource(manifest, localizedName) {
  const browserSettings = manifest?.browser_specific_settings;
  const legacyApplications = manifest?.applications;

  // Prefer identifiers whose purpose is to identify the same installed
  // extension across releases. The legacy and current Gecko locations are
  // treated as aliases so migrating between them does not rotate the ID.
  const manifestKey = nonemptyString(manifest?.key);
  if (manifestKey) {
    return { declaredIdentifier: { type: "manifest-key", value: manifestKey } };
  }

  const geckoId = firstNonemptyString(
    browserSettings?.gecko?.id,
    legacyApplications?.gecko?.id,
  );
  if (geckoId) {
    return { declaredIdentifier: { type: "gecko-id", value: geckoId } };
  }

  // Chrome manifests commonly omit their store ID/key and Safari manifests do
  // not carry the containing app's bundle identifier. In that case use only
  // extension/publisher metadata that normally survives a release. Hashing the
  // complete manifest would rotate runtime.id and all physical storage keys on
  // every version, permission, or script update.
  return {
    name: firstNonemptyString(manifest?.name, localizedName),
    shortName: nonemptyString(manifest?.short_name),
    author: nonemptyString(manifest?.author),
    homepageUrl: nonemptyString(manifest?.homepage_url),
    updateUrl: firstNonemptyString(
      browserSettings?.gecko?.update_url,
      legacyApplications?.gecko?.update_url,
      manifest?.update_url,
    ),
    defaultLocale: nonemptyString(manifest?.default_locale),
  };
}

function createExtensionIdentity(manifest, localizedName = manifest?.name) {
  const canonicalName = firstNonemptyString(manifest?.name, localizedName);
  const slug = String(canonicalName || "converted-extension")
    .replace(/[^a-z0-9]+/gi, "-")
    .replace(/-+$/, "")
    .replace(/^-+/, "")
    .toLowerCase();
  return `${slug || "converted-extension"}-${fingerprint(
    createIdentitySource(manifest, localizedName),
  )}`;
}

module.exports = { createExtensionIdentity, fingerprint, stableSerialize };
