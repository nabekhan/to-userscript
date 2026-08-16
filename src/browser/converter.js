import capabilityAnalyzerModule from "../capabilityAnalyzer.js";
import extensionIdentityModule from "../extensionIdentity.js";
import extensionReferenceModule from "../extensionReference.js";
import managerProfilesModule from "../managerProfiles.js";
import scriptAssemblerModule from "../scriptAssembler.js";
import handlePostMessageTemplate from "../templates/abstractionLayer.handle_postmessage.template.js?raw";
import postMessageTemplate from "../templates/abstractionLayer.postmessage.template.js?raw";
import userscriptAbstractionTemplate from "../templates/abstractionLayer.userscript.template.js?raw";
import messagingTemplate from "../templates/messaging.template.js?raw";
import orchestrationTemplate from "../templates/orchestration.template.js?raw";
import polyfillTemplate from "../templates/polyfill.template.js?raw";
import {
  convertMatchPatternToRegExp,
  convertMatchPatternToRegExpString,
  dirname,
  extname,
  matchGlobPattern,
  normalizePath,
} from "./primitives.js";

const { analyzeCapabilities, annotateMissingWebAccessibleResources } =
  capabilityAnalyzerModule;
const { createExtensionIdentity } = extensionIdentityModule;
const { normalizeManifestResourcePath, resolveExtensionReferencePath } =
  extensionReferenceModule;
const { deriveRequiredGmGrants } = managerProfilesModule;
const {
  generateBackgroundExecutionLogic,
  generateCombinedExecutionLogic,
  generateStartupGuard,
} = scriptAssemblerModule;

const textDecoder = new TextDecoder("utf-8");
const textEncoder = new TextEncoder();
const MAX_INLINE_ASSET_BYTES = 10 * 1024 * 1024;
const TEXT_EXTENSIONS = new Set([
  ".html",
  ".htm",
  ".js",
  ".mjs",
  ".css",
  ".json",
  ".svg",
  ".txt",
  ".xml",
]);
const GRANT_ANALYSIS_EXTENSIONS = new Set([
  ".js",
  ".mjs",
  ".cjs",
  ".html",
  ".htm",
]);
const HTML_ASSET_ATTRIBUTES = Object.freeze({
  audio: new Set(["src"]),
  embed: new Set(["src"]),
  iframe: new Set(["src"]),
  img: new Set(["src", "srcset"]),
  input: new Set(["src"]),
  link: new Set(["href"]),
  object: new Set(["data"]),
  script: new Set(["src"]),
  source: new Set(["src", "srcset"]),
  track: new Set(["src"]),
  video: new Set(["poster", "src"]),
});
const HTML_TAG_PATTERN = /<\s*([a-z][\w:-]*)([^>]*)>/gi;
const HTML_ATTRIBUTE_PATTERN =
  /\b(srcset|src|href|poster|data)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/gi;

function srcsetReferences(value) {
  if (/^\s*data:/i.test(value)) return [];
  return value
    .split(",")
    .map((candidate) => candidate.trim().split(/\s+/, 1)[0])
    .filter(Boolean);
}

function extractHtmlAssetReferences(content) {
  const references = [];
  HTML_TAG_PATTERN.lastIndex = 0;
  let tagMatch;
  while ((tagMatch = HTML_TAG_PATTERN.exec(content))) {
    const allowed = HTML_ASSET_ATTRIBUTES[tagMatch[1].toLowerCase()];
    if (!allowed) continue;
    HTML_ATTRIBUTE_PATTERN.lastIndex = 0;
    let attributeMatch;
    while ((attributeMatch = HTML_ATTRIBUTE_PATTERN.exec(tagMatch[2]))) {
      const attribute = attributeMatch[1].toLowerCase();
      if (!allowed.has(attribute)) continue;
      const value = attributeMatch[2] ?? attributeMatch[3] ?? attributeMatch[4];
      references.push(
        ...(attribute === "srcset" ? srcsetReferences(value) : [value]),
      );
    }
  }
  return references;
}

function replaceHtmlAssetReference(content, assetPath, dataUrl) {
  HTML_TAG_PATTERN.lastIndex = 0;
  return content.replace(
    HTML_TAG_PATTERN,
    (fullTag, tagName, attributeSource) => {
      const allowed = HTML_ASSET_ATTRIBUTES[tagName.toLowerCase()];
      if (!allowed) return fullTag;
      HTML_ATTRIBUTE_PATTERN.lastIndex = 0;
      const replacedAttributes = attributeSource.replace(
        HTML_ATTRIBUTE_PATTERN,
        (fullAttribute, attributeName, double, single, unquoted) => {
          const attribute = attributeName.toLowerCase();
          if (!allowed.has(attribute)) return fullAttribute;
          const value = double ?? single ?? unquoted;
          let replacement = value;
          if (attribute === "srcset") {
            if (/^\s*data:/i.test(value)) return fullAttribute;
            replacement = value
              .split(",")
              .map((candidate) => {
                const leading = candidate.match(/^\s*/)[0];
                const trimmed = candidate.trim();
                const separator = trimmed.search(/\s/);
                const url =
                  separator < 0 ? trimmed : trimmed.slice(0, separator);
                const descriptor =
                  separator < 0 ? "" : trimmed.slice(separator);
                return `${leading}${url === assetPath ? dataUrl : url}${descriptor}`;
              })
              .join(",");
          } else if (value === assetPath) {
            replacement = dataUrl;
          } else {
            return fullAttribute;
          }
          const quote =
            double !== undefined ? '"' : single !== undefined ? "'" : '"';
          return `${attributeName}=${quote}${replacement}${quote}`;
        },
      );
      const prefix = fullTag.slice(
        0,
        fullTag.length - attributeSource.length - 1,
      );
      return `${prefix}${replacedAttributes}>`;
    },
  );
}

function decodeText(bytes) {
  return textDecoder.decode(bytes);
}

function collectGrantAnalysisSources(files) {
  const sources = {};
  for (const [filePath, bytes] of files) {
    if (GRANT_ANALYSIS_EXTENSIONS.has(extname(filePath).toLowerCase())) {
      sources[filePath] = decodeText(bytes);
    }
  }
  return sources;
}

function bytesToBase64(bytes) {
  let binary = "";
  const chunkSize = 32 * 1024;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    const chunk = bytes.subarray(
      offset,
      Math.min(bytes.length, offset + chunkSize),
    );
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

function mimeTypeForPath(filePath) {
  const types = {
    ".html": "text/html",
    ".htm": "text/html",
    ".js": "text/javascript",
    ".mjs": "text/javascript",
    ".css": "text/css",
    ".json": "application/json",
    ".txt": "text/plain",
    ".xml": "application/xml",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".gif": "image/gif",
    ".svg": "image/svg+xml",
    ".webp": "image/webp",
    ".ico": "image/x-icon",
    ".bmp": "image/bmp",
    ".woff": "font/woff",
    ".woff2": "font/woff2",
    ".ttf": "font/ttf",
    ".otf": "font/otf",
    ".eot": "application/vnd.ms-fontobject",
    ".mp3": "audio/mpeg",
    ".wav": "audio/wav",
    ".ogg": "audio/ogg",
    ".mp4": "video/mp4",
    ".webm": "video/webm",
    ".pdf": "application/pdf",
  };
  return types[extname(filePath)] || "application/octet-stream";
}

function resolveReference(
  files,
  rawReference,
  baseDirectory = "",
  allowRootFallback = false,
) {
  const candidate = resolveExtensionReferencePath(rawReference, {
    baseDirectory,
    allowRootRelative: true,
    decode: true,
    stripQueryAndFragment: true,
  });
  if (files.has(candidate)) return candidate;

  const pathOnly = rawReference.split(/[?#]/, 1)[0];
  let decoded;
  try {
    decoded = decodeURIComponent(pathOnly);
  } catch {
    // The canonical resolver above always reports this first.
    decoded = pathOnly;
  }
  const rootRelative = decoded.startsWith("/");
  const containsParentSegment = decoded.split("/").includes("..");
  if (allowRootFallback && !rootRelative && !containsParentSegment) {
    const rootCandidate = resolveExtensionReferencePath(rawReference, {
      allowRootRelative: true,
      decode: true,
      stripQueryAndFragment: true,
    });
    if (files.has(rootCandidate)) return rootCandidate;
  }
  throw new Error(`Extension file was not found: ${rawReference}`);
}

function createLocale(files, manifest, preferredLocale = null) {
  const requested = preferredLocale || manifest.default_locale || "en";
  const candidates = [...new Set([requested, manifest.default_locale || "en"])];
  let messages = null;
  let usedLocale = requested;
  for (const locale of candidates) {
    const localePath = `_locales/${locale}/messages.json`;
    if (!files.has(localePath)) continue;
    try {
      messages = JSON.parse(decodeText(files.get(localePath)));
      usedLocale = locale;
      break;
    } catch {
      // A malformed locale should not make an otherwise valid extension unusable.
    }
  }
  const localize = (value) => {
    if (!messages || typeof value !== "string") return value;
    return value.replace(
      /__MSG_(\w+)__/g,
      (match, key) => messages[key]?.message || match,
    );
  };
  localize.messages = messages;
  localize.locale = usedLocale;
  return localize;
}

function parseManifest(files, preferredLocale) {
  const manifestBytes = files.get("manifest.json");
  if (!manifestBytes) throw new Error("manifest.json is missing");
  let manifest;
  try {
    manifest = JSON.parse(decodeText(manifestBytes));
  } catch (error) {
    throw new Error(`manifest.json is not valid JSON: ${error.message}`);
  }
  if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) {
    throw new Error("manifest.json must contain an object");
  }

  const localize = createLocale(files, manifest, preferredLocale);
  const name = localize(manifest.name) || "Unknown Extension";
  const description = localize(manifest.description) || "";
  const parsedManifest = {
    ...manifest,
    name,
    version: manifest.version || "0.0.0",
    description,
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
    _id: createExtensionIdentity(manifest, name),
  };
  parsedManifest.content_scripts = parsedManifest.content_scripts
    .filter((entry) => entry?.matches && (entry.js || entry.css))
    .map((entry) => ({
      ...entry,
      js: (entry.js || []).map(normalizeManifestResourcePath),
      css: (entry.css || []).map(normalizeManifestResourcePath),
    }));

  return { parsedManifest, localize };
}

function readDeclaredFiles(files, manifest) {
  const jsContents = {};
  const cssContents = {};
  const contentErrors = [];
  for (const registration of manifest.content_scripts) {
    for (const scriptPath of registration.js || []) {
      if (Object.hasOwn(jsContents, scriptPath)) continue;
      try {
        const resolved = resolveReference(files, scriptPath);
        jsContents[scriptPath] = decodeText(files.get(resolved));
      } catch (error) {
        contentErrors.push(
          `Failed to read JS file ${scriptPath}: ${error.message}`,
        );
      }
    }
    for (const stylePath of registration.css || []) {
      if (Object.hasOwn(cssContents, stylePath)) continue;
      try {
        const resolved = resolveReference(files, stylePath);
        cssContents[stylePath] = decodeText(files.get(resolved));
      } catch (error) {
        contentErrors.push(
          `Failed to read CSS file ${stylePath}: ${error.message}`,
        );
      }
    }
  }

  if (contentErrors.length) {
    throw new Error(
      `Failed to read required content-script resources:\n${contentErrors
        .map((error) => `- ${error}`)
        .join("\n")}`,
    );
  }

  const backgroundPaths = manifest.background?.service_worker
    ? [manifest.background.service_worker]
    : manifest.background?.scripts || [];
  const backgroundJsContents = {};
  const backgroundErrors = [];
  for (const scriptPath of backgroundPaths) {
    const normalized = normalizeManifestResourcePath(scriptPath);
    try {
      const resolved = resolveReference(files, normalized);
      backgroundJsContents[normalized] = decodeText(files.get(resolved));
    } catch (error) {
      backgroundErrors.push(
        `Failed to read background script ${normalized}: ${error.message}`,
      );
    }
  }
  if (backgroundErrors.length) {
    throw new Error(
      `Failed to read required background scripts:\n${backgroundErrors
        .map((error) => `- ${error}`)
        .join("\n")}`,
    );
  }
  return { jsContents, cssContents, backgroundJsContents };
}

function pagePathFor(manifest, pageType) {
  if (pageType === "options") {
    return manifest.options_ui?.page || manifest.options_page || null;
  }
  return (
    manifest.action?.default_popup ||
    manifest.browser_action?.default_popup ||
    manifest.page_action?.default_popup ||
    null
  );
}

class BrowserAssetBuilder {
  constructor(files, localize, warnings) {
    this.files = files;
    this.localize = localize;
    this.warnings = warnings;
    this.assets = {};
    this.processing = new Set();
    this.missingWebAccessibleResources = [];
  }

  extractReferences(content, type) {
    if (type === "HTML") {
      return [
        ...new Set(
          extractHtmlAssetReferences(content).filter(
            (reference) =>
              reference &&
              !/^(?:data:|https?:|\/\/|#|javascript:|mailto:|[a-z][\w+.-]*:)/i.test(
                reference,
              ),
          ),
        ),
      ];
    }

    const regex = /url\s*\(\s*["']?([^"')]+)["']?\s*\)/gi;
    const references = [];
    let match;
    let count = 0;
    while ((match = regex.exec(content)) && count < 1_000) {
      count += 1;
      const reference = match[1];
      if (
        !reference ||
        /^(?:data:|https?:|\/\/|#|javascript:|mailto:|[a-z][\w+.-]*:)/i.test(
          reference,
        )
      ) {
        continue;
      }
      references.push(reference);
    }
    return [...new Set(references)];
  }

  replaceReference(content, reference, dataUrl) {
    const escaped = reference.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const cssPattern = new RegExp(
      `url\\s*\\(\\s*["']?${escaped}["']?\\s*\\)`,
      "gi",
    );
    return replaceHtmlAssetReference(
      content.replace(cssPattern, `url("${dataUrl}")`),
      reference,
      dataUrl,
    );
  }

  async processTextAsset(filePath, type) {
    if (this.processing.has(filePath))
      return decodeText(this.files.get(filePath));
    this.processing.add(filePath);
    let content = decodeText(this.files.get(filePath));
    const references = this.extractReferences(content, type);
    for (const reference of references) {
      try {
        const resolved = resolveReference(
          this.files,
          reference,
          dirname(filePath),
          true,
        );
        const data = this.files.get(resolved);
        if (data.byteLength > MAX_INLINE_ASSET_BYTES) {
          throw new Error(
            `Asset is too large to inline (${data.byteLength} bytes): ${resolved}`,
          );
        }
        const extension = extname(resolved);
        let base64;
        if ([".html", ".htm", ".css"].includes(extension)) {
          const nestedType = extension === ".css" ? "CSS" : "HTML";
          const nested = await this.processTextAsset(resolved, nestedType);
          base64 = bytesToBase64(textEncoder.encode(nested));
        } else {
          base64 = bytesToBase64(data);
        }
        content = this.replaceReference(
          content,
          reference,
          `data:${mimeTypeForPath(resolved)};base64,${base64}`,
        );
      } catch (error) {
        throw new Error(
          `Could not inline ${reference} from ${filePath}: ${error.message}`,
        );
      }
    }
    this.processing.delete(filePath);
    return content;
  }

  async addPage(manifest, pageType) {
    const declaredPath = pagePathFor(manifest, pageType);
    if (!declaredPath || typeof declaredPath !== "string") return null;
    try {
      const resolved = resolveReference(this.files, declaredPath);
      const html = await this.processTextAsset(resolved, "HTML");
      this.assets[resolved] = this.localize(html);
      return resolved;
    } catch (error) {
      throw new Error(
        `Could not bundle the declared ${pageType} page: ${error.message}`,
      );
    }
  }

  async addWebAccessibleResources(manifest) {
    const patterns = [];
    for (const resource of manifest.web_accessible_resources || []) {
      if (typeof resource === "string") patterns.push(resource);
      else if (Array.isArray(resource?.resources))
        patterns.push(...resource.resources);
    }
    const normalizedPatterns = patterns.map(normalizeManifestResourcePath);
    const packagedPaths = [...this.files.keys()];
    const missingExactResources = [];
    for (const normalizedPattern of normalizedPatterns) {
      if (
        normalizedPattern.includes("*") ||
        this.files.has(normalizedPattern)
      ) {
        continue;
      }
      if (
        packagedPaths.some((filePath) =>
          filePath.startsWith(`${normalizedPattern}/`),
        )
      ) {
        throw new Error(
          `Declared web-accessible resource is not a regular file: ${normalizedPattern}`,
        );
      }
      missingExactResources.push(normalizedPattern);
    }
    this.missingWebAccessibleResources = [
      ...new Set([
        ...this.missingWebAccessibleResources,
        ...missingExactResources,
      ]),
    ].sort((left, right) => left.localeCompare(right));
    const matchingPaths = packagedPaths.filter((filePath) =>
      normalizedPatterns.some((pattern) => matchGlobPattern(pattern, filePath)),
    );
    for (const filePath of matchingPaths) {
      if (Object.hasOwn(this.assets, filePath)) continue;
      try {
        const extension = extname(filePath);
        if (extension === ".css") {
          this.assets[filePath] = await this.processTextAsset(filePath, "CSS");
        } else if (TEXT_EXTENSIONS.has(extension)) {
          this.assets[filePath] = this.localize(
            decodeText(this.files.get(filePath)),
          );
        } else {
          const data = this.files.get(filePath);
          if (data.byteLength > MAX_INLINE_ASSET_BYTES) {
            throw new Error(
              `Web-accessible asset is too large to bundle (${data.byteLength} bytes): ${filePath}`,
            );
          }
          this.assets[filePath] = bytesToBase64(data);
        }
      } catch (error) {
        throw new Error(
          `Could not bundle web-accessible resource ${filePath}: ${error.message}`,
        );
      }
    }
  }

  async build(manifest) {
    const optionsDeclared = pagePathFor(manifest, "options");
    const popupDeclared = pagePathFor(manifest, "popup");
    let optionsPagePath = null;
    let popupPagePath = null;
    if (optionsDeclared && popupDeclared && optionsDeclared === popupDeclared) {
      popupPagePath = await this.addPage(manifest, "popup");
      optionsPagePath = popupPagePath;
    } else {
      optionsPagePath = await this.addPage(manifest, "options");
      popupPagePath = await this.addPage(manifest, "popup");
    }
    await this.addWebAccessibleResources(manifest);
    return {
      assetsMap: this.assets,
      optionsPagePath,
      popupPagePath,
      missingWebAccessibleResources: [...this.missingWebAccessibleResources],
    };
  }
}

function iconDataUrl(manifest, files, warnings) {
  const candidates = Object.keys(manifest.icons || {})
    .map((size) => Number.parseInt(size, 10))
    .filter(Number.isFinite)
    .sort((left, right) => Math.abs(left - 48) - Math.abs(right - 48));
  if (!candidates.length) return null;
  try {
    const iconPath = resolveReference(
      files,
      manifest.icons[String(candidates[0])],
    );
    const data = files.get(iconPath);
    if (data.byteLength > MAX_INLINE_ASSET_BYTES) {
      warnings.push(`Extension icon is too large to inline: ${iconPath}`);
      return null;
    }
    return `data:${mimeTypeForPath(iconPath)};base64,${bytesToBase64(data)}`;
  } catch (error) {
    warnings.push(`Could not read the extension icon: ${error.message}`);
    return null;
  }
}

function sanitizeMetadataValue(value, fallback = "") {
  return (
    String(value ?? fallback)
      .replace(/[\r\n\u2028\u2029]+/g, " ")
      .trim() || fallback
  );
}

function generateMetadata(manifest, icon, requiredGmGrants = []) {
  const lines = ["// ==UserScript=="];
  lines.push(
    `// @name        ${sanitizeMetadataValue(manifest.name, "Converted Extension")}`,
  );
  lines.push(
    `// @version     ${sanitizeMetadataValue(manifest.version, "1.0.0")}`,
  );
  if (manifest.description) {
    lines.push(
      `// @description ${sanitizeMetadataValue(manifest.description)}`,
    );
  }
  if (manifest.author)
    lines.push(`// @author      ${sanitizeMetadataValue(manifest.author)}`);
  const matches = new Set();
  for (const registration of manifest.content_scripts || []) {
    for (const match of registration.matches || []) {
      matches.add(match === "<all_urls>" ? "*://*/*" : match);
    }
  }
  if (!matches.size) matches.add("*://*/*");
  matches.forEach((match) =>
    lines.push(`// @match       ${sanitizeMetadataValue(match)}`),
  );
  if (requiredGmGrants.length > 0) {
    requiredGmGrants.forEach((grant) => lines.push(`// @grant       ${grant}`));
  } else {
    lines.push("// @grant       none");
  }
  if (icon) lines.push(`// @icon        ${icon}`);
  const order = { "document-start": 1, "document-end": 2, "document-idle": 3 };
  let earliest = "document-idle";
  for (const registration of manifest.content_scripts || []) {
    const runAt = registration.run_at?.replaceAll("_", "-") || "document-idle";
    if (order[runAt] < order[earliest]) earliest = runAt;
  }
  lines.push(`// @run-at      ${earliest}`);
  lines.push("// @inject-into content");
  if (
    !manifest.content_scripts?.length ||
    manifest.content_scripts.every(
      (registration) => registration.all_frames !== true,
    )
  ) {
    lines.push("// @noframes");
  }
  lines.push("// ==/UserScript==", "");
  return lines.join("\n");
}

function prepareCssData(cssContents) {
  return `{${Object.entries(cssContents)
    .map(
      ([filePath, content]) =>
        `    ${JSON.stringify(filePath)}: ${JSON.stringify(content)}`,
    )
    .join(",\n")}}`;
}

function structureRegistrations(manifest, jsContents, cssContents) {
  return (manifest.content_scripts || []).map((registration, index) => {
    const safeRegistration =
      registration && typeof registration === "object" ? registration : {};
    const runAt =
      typeof safeRegistration.run_at === "string"
        ? safeRegistration.run_at.replaceAll("_", "-")
        : "document-idle";
    return {
      index,
      matches:
        safeRegistration.matches === undefined ? [] : safeRegistration.matches,
      excludeMatches:
        safeRegistration.exclude_matches === undefined
          ? []
          : safeRegistration.exclude_matches,
      includeGlobs:
        safeRegistration.include_globs === undefined
          ? []
          : safeRegistration.include_globs,
      excludeGlobs:
        safeRegistration.exclude_globs === undefined
          ? []
          : safeRegistration.exclude_globs,
      allFrames: safeRegistration.all_frames === true,
      runAt: ["document-start", "document-end", "document-idle"].includes(runAt)
        ? runAt
        : "document-idle",
      scripts: Array.isArray(safeRegistration.js)
        ? safeRegistration.js
            .filter(
              (filePath) =>
                typeof filePath === "string" &&
                Object.hasOwn(jsContents, filePath),
            )
            .map((filePath) => ({
              path: filePath,
              content: jsContents[filePath],
            }))
        : [],
      styles: Array.isArray(safeRegistration.css)
        ? safeRegistration.css.filter(
            (filePath) =>
              typeof filePath === "string" &&
              Object.hasOwn(cssContents, filePath),
          )
        : [],
    };
  });
}

function buildBackground(backgroundContents, scriptName) {
  return generateBackgroundExecutionLogic(backgroundContents, scriptName);
}

function buildPolyfill(target, assetsMap, manifest) {
  const abstraction =
    target === "postmessage"
      ? postMessageTemplate
      : `${handlePostMessageTemplate}\n\n${userscriptAbstractionTemplate}`;
  const assetJson =
    target === "postmessage"
      ? "{{EXTENSION_ASSETS_MAP}}"
      : JSON.stringify(assetsMap, null, 2);
  return `
${messagingTemplate}

${abstraction}

const EXTENSION_ASSETS_MAP = ${assetJson};

${polyfillTemplate
  .replaceAll("{{IS_IFRAME}}", target === "postmessage" ? "true" : "false")
  .replaceAll("{{SCRIPT_ID}}", manifest._id)}
`;
}

function buildUserscript({
  manifest,
  metadata,
  jsContents,
  cssContents,
  backgroundJsContents,
  assets,
  icon,
  compatibility,
  locale,
}) {
  const registrations = structureRegistrations(
    manifest,
    jsContents,
    cssContents,
  );
  const combinedExecution = generateCombinedExecutionLogic(
    registrations,
    manifest.name,
  );
  const polyfill = buildPolyfill("userscript", assets.assetsMap, manifest);
  const iframePolyfill = buildPolyfill(
    "postmessage",
    assets.assetsMap,
    manifest,
  );
  const replacements = {
    "{{SCRIPT_NAME}}": JSON.stringify(manifest.name),
    "{{INJECTED_MANIFEST}}": JSON.stringify(manifest),
    "{{EXTENSION_CSS_DATA}}": prepareCssData(cssContents),
    "{{CONVERT_MATCH_PATTERN_FUNCTION_STRING}}":
      convertMatchPatternToRegExpString.toString(),
    "{{CONVERT_MATCH_PATTERN_TO_REGEXP_FUNCTION}}":
      convertMatchPatternToRegExp.toString(),
    "{{COMBINED_EXECUTION_LOGIC}}": combinedExecution,
    "{{OPTIONS_PAGE_PATH}}": assets.optionsPagePath
      ? JSON.stringify(assets.optionsPagePath)
      : "null",
    "{{POPUP_PAGE_PATH}}": assets.popupPagePath
      ? JSON.stringify(assets.popupPagePath)
      : "null",
    "{{EXTENSION_ICON}}": icon ? JSON.stringify(icon) : "null",
    "{{UNIFIED_POLYFILL_FOR_IFRAME}}": JSON.stringify(iframePolyfill),
    "{{LOCALE}}": JSON.stringify(locale.messages || {}),
    "{{USED_LOCALE}}": JSON.stringify(locale.locale || "en"),
  };
  const placeholderPattern = new RegExp(
    Object.keys(replacements)
      .map((placeholder) =>
        placeholder.replace(/[-/\\^$*+?.()|[\]{}]/g, "\\$&"),
      )
      .join("|"),
    "g",
  );
  const orchestration = orchestrationTemplate.replace(
    placeholderPattern,
    (placeholder) => String(replacements[placeholder]),
  );
  const logging = `
  const SCRIPT_NAME = ${JSON.stringify(manifest.name)};
  const _log = (...args) => {};
  const _warn = (...args) => console.warn(\`[\${typeof SCRIPT_NAME === 'string' ? SCRIPT_NAME : '[USERSCRIPT_CONVERTED]'}]\`, ...args);
  const _error = (...args) => console.error(\`[\${typeof SCRIPT_NAME === 'string' ? SCRIPT_NAME : '[USERSCRIPT_CONVERTED]'}]\`, ...args);
  `;
  const compatibilitySource = `
    const TO_USERSCRIPT_COMPATIBILITY_REPORT = Object.freeze(${JSON.stringify(compatibility)});
    if (TO_USERSCRIPT_COMPATIBILITY_REPORT.viability !== "compatible") {
      _warn("Conversion compatibility: " + TO_USERSCRIPT_COMPATIBILITY_REPORT.viability + " for " + TO_USERSCRIPT_COMPATIBILITY_REPORT.profile,
        TO_USERSCRIPT_COMPATIBILITY_REPORT.findings.filter((finding) => finding.required && (finding.status === "partial" || finding.status === "unsupported")));
    }
  `;
  const channelBootstrap = `
    const TO_USERSCRIPT_CHANNEL_TOKEN = (() => {
      if (typeof crypto === "undefined" || typeof crypto.getRandomValues !== "function") {
        throw new Error("Secure browser randomness is required for the converted extension bridge");
      }
      const bytes = new Uint8Array(32);
      crypto.getRandomValues(bytes);
      return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
    })();
  `;
  const startupGuard = generateStartupGuard(manifest._id);

  return [
    metadata,
    "(function() {",
    startupGuard,
    "    // - Logging",
    logging,
    compatibilitySource,
    channelBootstrap,
    "    // - Unified Polyfill",
    polyfill,
    "   // - Background Script Environment",
    buildBackground(backgroundJsContents, manifest.name),
    "    // - Orchestration Logic",
    orchestration,
    "})();",
  ].join("\n");
}

function safeDownloadStem(name) {
  return (
    String(name || "converted-extension")
      .normalize("NFKD")
      .replace(/[^a-z0-9._-]+/gi, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 96) || "converted-extension"
  );
}

export async function convertBrowserExtension({
  files,
  preferredLocale = null,
  source = {},
}) {
  if (!(files instanceof Map))
    throw new TypeError("files must be a Map of extension paths");
  const warnings = [...(source.warnings || [])];
  const { parsedManifest: manifest, localize } = parseManifest(
    files,
    preferredLocale,
  );
  const { jsContents, cssContents, backgroundJsContents } = readDeclaredFiles(
    files,
    manifest,
  );
  const compatibility = analyzeCapabilities(manifest, {
    ...jsContents,
    ...backgroundJsContents,
  });
  const assetBuilder = new BrowserAssetBuilder(files, localize, warnings);
  for (const declaredPath of Object.keys(cssContents)) {
    try {
      const resolved = resolveReference(files, declaredPath);
      cssContents[declaredPath] = await assetBuilder.processTextAsset(
        resolved,
        "CSS",
      );
    } catch (error) {
      throw new Error(
        `Could not bundle declared content-script CSS ${declaredPath}: ${error.message}`,
      );
    }
  }
  const assets = await assetBuilder.build(manifest);
  annotateMissingWebAccessibleResources(
    compatibility,
    assets.missingWebAccessibleResources,
  );
  const icon = iconDataUrl(manifest, files, warnings);
  const requiredGmGrants = deriveRequiredGmGrants(
    manifest,
    collectGrantAnalysisSources(files),
  );
  const metadata = generateMetadata(manifest, icon, requiredGmGrants);
  const userscript = buildUserscript({
    manifest,
    metadata,
    jsContents,
    cssContents,
    backgroundJsContents,
    assets,
    icon,
    compatibility,
    locale: localize,
  });
  const capabilityWarnings = compatibility.findings
    .filter(
      (finding) =>
        finding.required && ["partial", "unsupported"].includes(finding.status),
    )
    .map(
      (finding) =>
        `${finding.status}: ${finding.capability} — ${finding.description}`,
    );
  warnings.push(...capabilityWarnings);
  const extension = {
    name: manifest.name,
    version: manifest.version,
    description: manifest.description,
  };
  const stats = {
    inputFiles: files.size,
    jsFiles: Object.keys(jsContents).length,
    cssFiles: Object.keys(cssContents).length,
    backgroundScripts: Object.keys(backgroundJsContents).length,
    bundledAssets: Object.keys(assets.assetsMap).length,
    outputBytes: textEncoder.encode(userscript).byteLength,
  };
  const report = {
    schemaVersion: 1,
    converter: "to-userscript browser edition",
    target: "quoid",
    source: {
      container: source.container || "folder",
      root: source.root || "",
      entryCount: source.entryCount ?? files.size,
      expandedBytes: source.expandedBytes ?? null,
    },
    extension,
    stats,
    compatibility,
    warnings: [...new Set(warnings)],
  };
  const stem = safeDownloadStem(manifest.name);
  return {
    userscript,
    report,
    compatibility,
    extension,
    stats,
    warnings: report.warnings,
    filenames: {
      userscript: `${stem}.user.js`,
      report: `${stem}.compatibility.json`,
    },
  };
}

export const browserConverterInternals = Object.freeze({
  buildBackground,
  bytesToBase64,
  generateMetadata,
  parseManifest,
  resolveReference,
});
