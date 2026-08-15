const path = require("path");
const fs = require("fs").promises;
const debug = require("debug")("to-userscript:locales");
const { isContainedPath, resolveContainedFile } = require("./pathSafety");

const CONTROL_CHARACTER = /[\x00-\x1f\x7f]/;

function validateLocaleName(locale) {
  if (typeof locale !== "string" || locale.length === 0) {
    throw new Error("Locale must be a non-empty string");
  }
  if (CONTROL_CHARACTER.test(locale)) {
    throw new Error("Locale contains a control character");
  }
  if (locale.includes("/") || locale.includes("\\")) {
    throw new Error("Locale must not contain path separators");
  }
  if (locale === "." || locale === "..") {
    throw new Error("Locale must not contain path traversal segments");
  }
  return locale;
}

async function getExtensionRoot(manifestPath) {
  return fs.realpath(path.dirname(path.resolve(manifestPath)));
}

async function readLocale(extensionRoot, localeName) {
  const locale = validateLocaleName(localeName);
  const messagesPath = await resolveContainedFile(
    extensionRoot,
    `_locales/${locale}/messages.json`,
  );
  return JSON.parse(await fs.readFile(messagesPath, "utf8"));
}

async function getLocale(manifest, manifestPath, preferredLocale = null) {
  try {
    const LOCALE = preferredLocale || manifest.default_locale || "en";
    const extensionRoot = await getExtensionRoot(manifestPath);

    let locale = null;
    let usedLocale = LOCALE;
    try {
      locale = await readLocale(extensionRoot, LOCALE);
    } catch (localeError) {
      // If preferred locale fails, try default locale
      if (
        preferredLocale &&
        preferredLocale !== (manifest.default_locale || "en")
      ) {
        const fallbackLocale = manifest.default_locale || "en";
        try {
          locale = await readLocale(extensionRoot, fallbackLocale);
          usedLocale = fallbackLocale;
          debug(
            "Locale '%s' not found, using fallback '%s'",
            preferredLocale,
            fallbackLocale,
          );
        } catch (fallbackError) {
          debug(
            "No locale files found for '%s' or '%s', using raw text",
            preferredLocale,
            fallbackLocale,
          );
        }
      } else {
        debug("No locale file found for '%s', using raw text", LOCALE);
      }
    }

    function processString(str) {
      if (!locale || !str) {
        return str;
      }
      return str.replace(/__MSG_(\w+)__/g, (match, p1) => {
        return locale[p1]?.message || match;
      });
    }
    processString.__data = locale;
    processString.__locale = usedLocale;
    return processString;
  } catch (e) {
    debug("Error loading locale: %s", e.message);
    return (str) => str;
  }
}

/**
 * Gets localized extension name from manifest
 * @param {object} manifest - The extension manifest
 * @param {function} localeProcessor - Locale processing function from getLocale
 * @returns {string} Localized extension name
 */
function getLocalizedName(manifest, localeProcessor) {
  if (!manifest || !manifest.name) {
    return "Unknown Extension";
  }

  const name = localeProcessor ? localeProcessor(manifest.name) : manifest.name;
  return name || manifest.name || "Unknown Extension";
}

/**
 * Gets localized extension description from manifest
 * @param {object} manifest - The extension manifest
 * @param {function} localeProcessor - Locale processing function from getLocale
 * @returns {string} Localized extension description
 */
function getLocalizedDescription(manifest, localeProcessor) {
  if (!manifest || !manifest.description) {
    return "";
  }

  const description = localeProcessor
    ? localeProcessor(manifest.description)
    : manifest.description;
  return description || manifest.description || "";
}

/**
 * Lists available locales in the extension
 * @param {string} manifestPath - Path to the manifest file
 * @returns {Promise<Array<string>>} Array of available locale codes
 */
async function getAvailableLocales(manifestPath) {
  try {
    const extensionRoot = await getExtensionRoot(manifestPath);
    const localesDir = await fs.realpath(path.join(extensionRoot, "_locales"));
    if (!isContainedPath(extensionRoot, localesDir)) {
      throw new Error("Locales directory escapes the extension root");
    }
    if (!(await fs.stat(localesDir)).isDirectory()) {
      return [];
    }
    const entries = await fs.readdir(localesDir, { withFileTypes: true });

    const locales = [];
    for (const entry of entries) {
      if (entry.isDirectory()) {
        try {
          validateLocaleName(entry.name);
          await resolveContainedFile(
            extensionRoot,
            `_locales/${entry.name}/messages.json`,
          );
          locales.push(entry.name);
        } catch {
          // Skip directories without messages.json
        }
      }
    }

    return locales.sort();
  } catch (error) {
    debug("Error listing available locales: %s", error.message);
    return [];
  }
}

module.exports = {
  getLocale,
  getLocalizedName,
  getLocalizedDescription,
  getAvailableLocales,
};
