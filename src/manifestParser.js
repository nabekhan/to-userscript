const fs = require("fs").promises;
const path = require("path");
const debug = require("debug")("to-userscript:manifest");
const { normalizeManifestResourcePath } = require("./extensionReference");
const {
  getLocale,
  getLocalizedName,
  getLocalizedDescription,
} = require("./locales");
const { createExtensionIdentity } = require("./extensionIdentity");
const { resolveContainedFile } = require("./pathSafety");

async function parseManifest(manifestPath, preferredLocale = null) {
  try {
    const absoluteManifestPath = path.resolve(manifestPath);
    const extensionRoot = path.dirname(absoluteManifestPath);
    const resolvedManifestPath = await resolveContainedFile(
      extensionRoot,
      path.basename(absoluteManifestPath),
    );
    const content = await fs.readFile(resolvedManifestPath, "utf-8");
    const manifest = JSON.parse(content);
    const locale = await getLocale(
      manifest,
      absoluteManifestPath,
      preferredLocale,
    );

    // Use localization functions for name and description
    const localizedName = getLocalizedName(manifest, locale);
    const localizedDescription = getLocalizedDescription(manifest, locale);

    // Preserve the complete manifest for runtime.getManifest() and compatibility
    // analysis. Conversion-specific defaults are layered on top instead of
    // rebuilding a lossy subset of the extension's data model.
    const parsed = {
      ...manifest,
      name: localizedName,
      version: manifest.version || "0.0.0",
      description: localizedDescription,
      permissions: manifest.permissions || [],
      optional_permissions: manifest.optional_permissions || [],
      host_permissions: manifest.host_permissions || [],
      optional_host_permissions: manifest.optional_host_permissions || [],
      content_scripts: manifest.content_scripts || [],
      options_ui: manifest.options_ui || {},
      browser_action: manifest.browser_action || {},
      page_action: manifest.page_action || {},
      action: manifest.action || {},
      icons: manifest.icons || {},
      web_accessible_resources: manifest.web_accessible_resources || [],
      background: manifest.background || {},
      _id: createExtensionIdentity(manifest, localizedName),
    };

    if (parsed.content_scripts) {
      parsed.content_scripts = parsed.content_scripts.filter(
        (cs) => cs.matches && (cs.js || cs.css),
      );
      parsed.content_scripts.forEach((cs) => {
        // Preserve the exact ordering of scripts and styles - this is critical
        // for proper execution where scripts depend on each other.
        // Normalize paths here for consistency downstream.
        cs.js = (cs.js || []).map(normalizeManifestResourcePath);
        cs.css = (cs.css || []).map(normalizeManifestResourcePath);
      });
    }

    return { parsedManifest: parsed, locale };
  } catch (error) {
    debug(
      "Error reading or parsing manifest file at %s: %s",
      manifestPath,
      error.message,
    );
    return null;
  }
}

module.exports = { parseManifest };
