const path = require("path");
const debug = require("debug")("to-userscript:utils");

/**
 * Escapes characters in a string that have special meaning in regular expressions.
 * @param {string} s The string to escape.
 * @returns {string} The escaped string.
 */
function escapeRegex(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Converts a WebExtension match pattern to a regular-expression source.
 *
 * The returned expression is deliberately self-contained: this function is
 * stringified and embedded in generated userscripts by outputBuilder. A URL's
 * path and query are matched together, while its fragment is ignored, as the
 * WebExtension match-pattern rules require.
 *
 * @param {string} pattern The match pattern string.
 * @returns {string} A RegExp source string. Invalid patterns match nothing.
 */
function convertMatchPatternToRegExpString(pattern) {
  const NEVER_MATCH = "(?!)";

  const escapeLiteral = (value) =>
    value.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");

  // Schemes and hosts are case-insensitive, but paths are not. Encoding the
  // insensitive portions avoids making the entire RegExp case-insensitive.
  const escapeCaseInsensitiveLiteral = (value) =>
    Array.from(value, (character) => {
      if (/[a-z]/i.test(character)) {
        return `[${character.toLowerCase()}${character.toUpperCase()}]`;
      }
      return escapeLiteral(character);
    }).join("");

  const schemeSource = (scheme) => escapeCaseInsensitiveLiteral(scheme);

  if (pattern === "<all_urls>") {
    const networkSchemes = ["http", "https", "ws", "wss", "ftp"]
      .map(schemeSource)
      .join("|");
    const fileScheme = schemeSource("file");
    const dataScheme = schemeSource("data");

    return `^(?:(?:${networkSchemes}):\\/\\/[^#\\r\\n]*|${fileScheme}:\\/\\/[^#\\r\\n]*|${dataScheme}:[^#\\r\\n]*)(?:#.*)?$`;
  }

  if (typeof pattern !== "string" || pattern.length === 0) {
    return NEVER_MATCH;
  }

  const patternMatch = /^(\*|https?|wss?|ftp|file):\/\/(.*)$/i.exec(pattern);
  if (!patternMatch) return NEVER_MATCH;

  const scheme = patternMatch[1].toLowerCase();
  const remainder = patternMatch[2];
  const pathStart = remainder.indexOf("/");
  if (pathStart < 0) return NEVER_MATCH;

  let host = remainder.slice(0, pathStart);
  const pathPattern = remainder.slice(pathStart);

  if (
    (!host && scheme !== "file") ||
    pathPattern.includes("#") ||
    /[\u0000-\u001f\u007f]/.test(pattern)
  ) {
    return NEVER_MATCH;
  }

  let port = null;
  if (host.startsWith("[")) {
    const closingBracket = host.indexOf("]");
    if (closingBracket < 0) return NEVER_MATCH;

    const portPart = host.slice(closingBracket + 1);
    if (portPart && !portPart.startsWith(":")) return NEVER_MATCH;
    port = portPart ? portPart.slice(1) : null;
    host = host.slice(0, closingBracket + 1);
  } else {
    const firstColon = host.indexOf(":");
    if (firstColon >= 0) {
      // An unbracketed host can contain only the single colon introducing a
      // port. IPv6 hosts must use their URL form, such as [::1].
      if (firstColon !== host.lastIndexOf(":")) return NEVER_MATCH;
      port = host.slice(firstColon + 1);
      host = host.slice(0, firstColon);
    }
  }

  if (port !== null) {
    if (scheme === "file" || !/^(?:\*|\d{1,5})$/.test(port)) {
      return NEVER_MATCH;
    }
    if (port !== "*" && Number(port) > 65535) return NEVER_MATCH;
  }

  if (!host && scheme !== "file") return NEVER_MATCH;
  if (/[@/?#\s]/.test(host)) return NEVER_MATCH;

  let hostRegex;
  if (!host) {
    hostRegex = "";
  } else if (host === "*") {
    if (scheme === "file") return NEVER_MATCH;
    hostRegex = "(?:\\[[^\\]/?#]+\\]|[^\\s/:?#]+)";
  } else if (host.startsWith("*.")) {
    if (scheme === "file") return NEVER_MATCH;
    const suffix = host.slice(2);
    if (!suffix || suffix.includes("*")) return NEVER_MATCH;
    hostRegex = "(?:[^\\s./:#]+\\.)*" + escapeCaseInsensitiveLiteral(suffix);
  } else {
    if (host.includes("*")) return NEVER_MATCH;
    if (host.startsWith("[") && !/^\[[0-9a-f:.]+\]$/i.test(host)) {
      return NEVER_MATCH;
    }
    hostRegex = escapeCaseInsensitiveLiteral(host);
  }

  const portRegex =
    scheme === "file"
      ? ""
      : port === null || port === "*"
        ? "(?::\\d+)?"
        : `:${port}`;

  // WebExtension path wildcards include the query string, but cannot consume
  // a fragment. The fragment suffix is accepted separately and ignored.
  const pathRegex = pathPattern
    .split("*")
    .map(escapeLiteral)
    .join("[^#\\r\\n]*");

  const matchedSchemes =
    scheme === "*"
      ? `(?:${schemeSource("http")}|${schemeSource("https")})`
      : schemeSource(scheme);
  const credentialsRegex = scheme === "file" ? "" : "(?:[^/?#@]*@)?";

  return `^${matchedSchemes}:\\/\\/${credentialsRegex}${hostRegex}${portRegex}${pathRegex}(?:#.*)?$`;
}

/**
 * Creates a RegExp object from a match pattern string.
 * @param {string} pattern The match pattern string.
 * @returns {RegExp} The corresponding regular expression.
 */
function convertMatchPatternToRegExp(pattern) {
  try {
    return new RegExp(convertMatchPatternToRegExpString(pattern));
  } catch {
    // Keep malformed extension metadata from broadening script execution.
    return new RegExp("(?!)");
  }
}

/**
 * Normalizes a file path for consistent comparisons.
 * Replaces backslashes with forward slashes.
 * @param {string} filePath The file path to normalize.
 * @returns {string} The normalized file path.
 */
function normalizePath(filePath) {
  return path.normalize(filePath).replace(/\\/g, "/");
}

/**
 * Simple glob pattern matcher for web_accessible_resources
 * Supports * for any characters and ** for recursive directory matching
 * @param {string} pattern - The glob pattern
 * @param {string} path - The path to test
 * @returns {boolean} Whether the path matches the pattern
 */
function matchGlobPattern(pattern, path) {
  if (!pattern || !path) return false;

  // Normalize paths to use forward slashes
  pattern = pattern.replace(/\\/g, "/");
  path = path.replace(/\\/g, "/");

  // Handle exact matches first
  if (pattern === path) return true;

  // Convert glob pattern to regex
  // Escape special regex chars except * and **
  let regexPattern = pattern
    .replace(/[.+?^${}()|[\]\\]/g, "\\$&") // Escape regex chars
    .replace(/\*\*/g, "__DOUBLESTAR__") // Temporarily replace **
    .replace(/\*/g, "[^/]*") // * matches any chars except /
    .replace(/__DOUBLESTAR__/g, ".*"); // ** matches any chars including /

  // Ensure pattern matches from start to end
  regexPattern = "^" + regexPattern + "$";

  try {
    const regex = new RegExp(regexPattern);
    return regex.test(path);
  } catch (e) {
    debug("Invalid glob pattern: %s, Error: %s", pattern, e.message);
    return false;
  }
}

/**
 * Checks if a resource path matches any of the web_accessible_resources patterns
 * @param {string} resourcePath - The resource path to check
 * @param {Array} webAccessibleResources - Array of web_accessible_resources from manifest
 * @returns {boolean} Whether the resource is web accessible
 */
function isWebAccessibleResource(resourcePath, webAccessibleResources) {
  if (
    !Array.isArray(webAccessibleResources) ||
    webAccessibleResources.length === 0
  ) {
    return false;
  }

  // Normalize the resource path
  const normalizedPath = normalizePath(resourcePath).replace(/^\/+/, "");

  for (const webAccessibleResource of webAccessibleResources) {
    let patterns = [];

    // Handle both manifest v2 and v3 formats
    if (typeof webAccessibleResource === "string") {
      // Manifest v2 format: array of strings
      patterns = [webAccessibleResource];
    } else if (
      webAccessibleResource &&
      Array.isArray(webAccessibleResource.resources)
    ) {
      // Manifest v3 format: objects with resources array
      patterns = webAccessibleResource.resources;
    }

    // Check if the path matches any pattern
    for (const pattern of patterns) {
      if (matchGlobPattern(pattern, normalizedPath)) {
        return true;
      }
    }
  }

  return false;
}

function replaceComments(code) {
  const lines = code.split("\n");
  const output = [];
  const stack = []; // { level, title, indent, startIndex, contentCount }

  const headerRegex = /^(\s*)\/\/\s*(-+)\s*(.+)$/;

  lines.forEach((line) => {
    const match = line.match(headerRegex);
    if (match) {
      const indent = match[1] || "";
      const level = match[2].length;
      // Sanitize title: replace non-alphanumeric with space, collapse spaces
      let title = match[3]
        .trim()
        .replace(/[^a-zA-Z0-9 \-_]/g, " ")
        .replace(/\s+/g, " ")
        .trim();

      // Close regions of same or deeper level
      while (stack.length && stack[stack.length - 1].level >= level) {
        const region = stack.pop();
        if (region.contentCount > 0) {
          output.push(`${region.indent}// #endregion`);
        } else {
          // remove empty region opening
          output.splice(region.startIndex, 1);
        }
      }

      // Open new region
      const regionIndex = output.length;
      output.push(`${indent}// #region ${title}`);
      stack.push({
        level,
        title,
        indent,
        startIndex: regionIndex,
        contentCount: 0,
      });
    } else {
      // Regular line: add accumulated indentation from all open regions
      let accumulatedIndent = "";
      stack.forEach(() => {
        accumulatedIndent += "\t";
      });

      // Apply accumulated indentation to the line
      const indentedLine = accumulatedIndent + line;
      output.push(indentedLine);
      stack.forEach((region) => region.contentCount++);
    }
  });

  // Close any remaining open regions
  while (stack.length) {
    const region = stack.pop();
    if (region.contentCount > 0) {
      output.push(`${region.indent}// #endregion`);
    } else {
      output.splice(region.startIndex, 1);
    }
  }

  return output.join("\n");
}

module.exports = {
  convertMatchPatternToRegExpString,
  convertMatchPatternToRegExp,
  normalizePath,
  escapeRegex,
  matchGlobPattern,
  isWebAccessibleResource,
  replaceComments,
};
