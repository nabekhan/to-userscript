const debug = require("debug")("to-userscript:metadata");
const { getIcon } = require("./getIcon");
const { getManagerProfile } = require("./managerProfiles");

function sanitizeMetadataValue(value, fallback = "") {
  const normalized = String(value ?? fallback).replace(
    /[\r\n\u2028\u2029]+/g,
    " ",
  );
  return normalized.trim() || fallback;
}

function permissionToConnect(permission) {
  if (permission === "<all_urls>") return "*";
  const match = String(permission).match(
    /^(?:\*|https?|wss?|ftp):\/\/([^/]+)\//i,
  );
  return match ? match[1] : null;
}

function generateMetadata(
  parsedManifest,
  requiredGmGrants = [],
  extensionRoot = null,
  managerProfile = "quoid",
) {
  const { name, version, description, content_scripts, _id } = parsedManifest;
  const profile = getManagerProfile(managerProfile);

  const lines = ["// ==UserScript=="];
  lines.push(
    `// @name        ${sanitizeMetadataValue(name, "Converted Extension")}`,
  );
  lines.push(`// @version     ${sanitizeMetadataValue(version, "1.0.0")}`);
  if (description) {
    lines.push(`// @description ${sanitizeMetadataValue(description)}`);
  }
  if (parsedManifest.author) {
    lines.push(
      `// @author      ${sanitizeMetadataValue(parsedManifest.author)}`,
    );
  }
  if (profile.emitsNamespace) {
    lines.push(
      `// @namespace   to-userscript/${sanitizeMetadataValue(_id, "converted-extension")}`,
    );
  }

  const matches = new Set();
  const MATCH_REPLACEMENTS = {
    "<all_urls>": "*://*/*",
  };
  if (content_scripts) {
    content_scripts.forEach((cs) => {
      if (cs.matches) {
        cs.matches.forEach((match) =>
          matches.add(MATCH_REPLACEMENTS[match] || match),
        );
      }
    });
  }
  if (matches.size === 0) {
    debug(
      "No @match patterns found in manifest content_scripts. Adding '// @match *://*/*' as a fallback.",
    );
    lines.push("// @match       *://*/*");
  } else {
    matches.forEach((match) =>
      lines.push(`// @match       ${sanitizeMetadataValue(match)}`),
    );
  }
  // Do not aggregate manifest exclude_matches into userscript metadata. Those
  // exclusions belong to individual registrations; a global @exclude-match
  // can suppress another registration that intentionally includes the URL.
  // The generated runtime applies each registration's exclusions exactly.
  if (requiredGmGrants.length > 0) {
    requiredGmGrants.forEach((grant) =>
      lines.push(`// @grant       ${sanitizeMetadataValue(grant)}`),
    );
  } else {
    lines.push("// @grant       none");
  }

  if (profile.emitsConnect) {
    const connectHosts = new Set();
    const permissionSources = [
      parsedManifest.permissions,
      parsedManifest.optional_permissions,
      parsedManifest.host_permissions,
      parsedManifest.optional_host_permissions,
    ];
    for (const permissions of permissionSources) {
      for (const permission of permissions || []) {
        const host = permissionToConnect(permission);
        if (host) connectHosts.add(host);
      }
    }
    connectHosts.forEach((host) =>
      lines.push(`// @connect     ${sanitizeMetadataValue(host)}`),
    );
  }

  const iconDataUrl = getIcon(parsedManifest, extensionRoot);
  if (iconDataUrl) {
    lines.push(`// @icon        ${iconDataUrl}`);
  }

  let earliestRunAt = "document-idle";
  const runAtOrder = {
    "document-start": 1,
    "document-end": 2,
    "document-idle": 3,
  };

  if (content_scripts) {
    content_scripts.forEach((cs) => {
      // Note: Can be document-start or document_start formats
      const runAt = cs.run_at?.replaceAll("_", "-") || "document-idle";
      if (runAtOrder[runAt] < runAtOrder[earliestRunAt]) {
        earliestRunAt = runAt;
      }
    });
  }
  lines.push(`// @run-at      ${earliestRunAt}`);
  lines.push("// @inject-into content");
  const hasContentScripts = Boolean(content_scripts?.length);
  if (
    !hasContentScripts ||
    content_scripts.every((cs) => cs.all_frames !== true)
  ) {
    lines.push("// @noframes");
  }
  lines.push("// ==/UserScript==");
  lines.push("");

  return lines.join("\n");
}

module.exports = {
  generateMetadata,
  permissionToConnect,
  sanitizeMetadataValue,
};
