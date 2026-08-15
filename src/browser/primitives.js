export function normalizePath(filePath) {
  const segments = String(filePath).replace(/\\/g, "/").split("/");
  const output = [];
  for (const segment of segments) {
    if (!segment || segment === ".") continue;
    if (segment === "..") output.pop();
    else output.push(segment);
  }
  return output.join("/");
}

export function dirname(filePath) {
  const normalized = normalizePath(filePath);
  const separator = normalized.lastIndexOf("/");
  return separator < 0 ? "" : normalized.slice(0, separator);
}

export function extname(filePath) {
  const name = normalizePath(filePath).split("/").pop() || "";
  const dot = name.lastIndexOf(".");
  return dot <= 0 ? "" : name.slice(dot).toLowerCase();
}

export function matchGlobPattern(pattern, filePath) {
  if (!pattern || !filePath) return false;
  pattern = String(pattern).replace(/\\/g, "/");
  filePath = String(filePath).replace(/\\/g, "/");
  if (pattern === filePath) return true;
  const source = pattern
    .replace(/[.+?^${}()|[\]\\]/g, "\\$&")
    .replace(/\*\*/g, "__DOUBLESTAR__")
    .replace(/\*/g, "[^/]*")
    .replace(/__DOUBLESTAR__/g, ".*");
  try {
    return new RegExp(`^${source}$`).test(filePath);
  } catch {
    return false;
  }
}

export function convertMatchPatternToRegExpString(pattern) {
  const NEVER_MATCH = "(?!)";
  const escapeLiteral = (value) =>
    value.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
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
  if (typeof pattern !== "string" || pattern.length === 0) return NEVER_MATCH;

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
      if (firstColon !== host.lastIndexOf(":")) return NEVER_MATCH;
      port = host.slice(firstColon + 1);
      host = host.slice(0, firstColon);
    }
  }
  if (port !== null) {
    if (scheme === "file" || !/^(?:\*|\d{1,5})$/.test(port)) return NEVER_MATCH;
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
    if (host.startsWith("[") && !/^\[[0-9a-f:.]+\]$/i.test(host))
      return NEVER_MATCH;
    hostRegex = escapeCaseInsensitiveLiteral(host);
  }

  const portRegex =
    scheme === "file"
      ? ""
      : port === null || port === "*"
        ? "(?::\\d+)?"
        : `:${port}`;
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

export function convertMatchPatternToRegExp(pattern) {
  try {
    return new RegExp(convertMatchPatternToRegExpString(pattern));
  } catch {
    return new RegExp("(?!)");
  }
}
