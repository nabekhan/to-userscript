const {
  normalizePath,
  convertMatchPatternToRegExp,
  convertMatchPatternToRegExpString,
} = require("./utils");
const debug = require("debug")("to-userscript:output");
const templateManager = require("./templateManager");
const scriptAssembler = require("./scriptAssembler");
const { generateBuildPolyfillString } = require("./buildPolyfillString");
const { getIcon } = require("./getIcon");
const { AssetGenerator } = require("./assetsGenerator");
const {
  annotateMissingWebAccessibleResources,
} = require("./capabilityAnalyzer");

/**
 * Prepares CSS data for injection into the template.
 * @param {object} cssContents - Object mapping relative CSS paths to their content.
 * @returns {string} A string representation of the CSS data object for template injection.
 */
function prepareCssDataString(cssContents) {
  const extensionCss = {};
  for (const [relativePath, content] of Object.entries(cssContents)) {
    extensionCss[normalizePath(relativePath)] = JSON.stringify(content);
  }
  // Format as key: value pairs for embedding in the template object literal
  // IMPORTANT OTHERWISE IT GETS DOUBLE ESCAPED
  return (
    `{` +
    Object.entries(extensionCss)
      .map(([key, cssStr]) => `    "${key}": ${cssStr}`)
      .join(",\n") +
    `}`
  );
}

/**
 * Keeps each manifest content_scripts entry as an independent registration.
 * Reusing a file in multiple registrations is intentional: the browser would
 * execute that file whenever each matching registration applies.
 *
 * @param {object} parsedManifest - The parsed manifest object.
 * @param {object} jsContents - Object mapping relative JS paths to their content.
 * @param {object} cssContents - Object mapping relative CSS paths to their content.
 * @returns {Array<object>} Ordered content-script registrations.
 */
function structureContentScriptRegistrations(
  parsedManifest,
  jsContents,
  cssContents,
) {
  return (parsedManifest.content_scripts || []).map((config, index) => {
    const safeConfig = config && typeof config === "object" ? config : {};
    const runAt =
      typeof safeConfig.run_at === "string"
        ? safeConfig.run_at.replaceAll("_", "-")
        : "document-idle";
    const validRunAt = [
      "document-start",
      "document-end",
      "document-idle",
    ].includes(runAt)
      ? runAt
      : "document-idle";

    const scripts = [];
    const styles = [];

    if (Array.isArray(safeConfig.js)) {
      safeConfig.js.forEach((jsPath) => {
        if (typeof jsPath !== "string") return;
        const normalizedPath = normalizePath(jsPath);
        if (Object.prototype.hasOwnProperty.call(jsContents, normalizedPath)) {
          scripts.push({
            path: normalizedPath,
            content: jsContents[normalizedPath],
          });
        }
      });
    }

    if (Array.isArray(safeConfig.css)) {
      safeConfig.css.forEach((cssPath) => {
        if (typeof cssPath !== "string") return;
        const normalizedPath = normalizePath(cssPath);
        if (Object.prototype.hasOwnProperty.call(cssContents, normalizedPath)) {
          styles.push(normalizedPath);
        }
      });
    }

    return {
      index,
      matches: safeConfig.matches === undefined ? [] : safeConfig.matches,
      excludeMatches:
        safeConfig.exclude_matches === undefined
          ? []
          : safeConfig.exclude_matches,
      includeGlobs:
        safeConfig.include_globs === undefined ? [] : safeConfig.include_globs,
      excludeGlobs:
        safeConfig.exclude_globs === undefined ? [] : safeConfig.exclude_globs,
      allFrames: safeConfig.all_frames === true,
      runAt: validRunAt,
      scripts,
      styles,
    };
  });
}

function buildBackgroundExecutionString(backgroundJsContents = {}, scriptName) {
  return scriptAssembler.generateBackgroundExecutionLogic(
    Object.fromEntries(
      Object.entries(backgroundJsContents).map(([filePath, source]) => [
        normalizePath(filePath),
        source,
      ]),
    ),
    scriptName,
  );
}

/**
 * Asynchronously builds the final userscript content using templates and processed data.
 */
async function buildUserScript({
  metadataBlock,
  jsContents, // { 'path/to/script.js': 'content...' }
  cssContents, // { 'path/to/style.css': 'content...' }
  parsedManifest, // The parsed manifest object
  backgroundJsContents = {}, // background scripts map
  extensionRoot = null,
  locale,
  target = "userscript", // Build target
  ignoredAssets = null, // Ignored asset extensions
  compatibilityReport = null,
}) {
  debug("Generating unified assets map...");
  const assetGenerator = new AssetGenerator(
    extensionRoot,
    locale,
    ignoredAssets,
  );
  const {
    assetsMap,
    optionsPagePath,
    popupPagePath,
    missingWebAccessibleResources,
  } = await assetGenerator.generateAssetsMap(parsedManifest);
  annotateMissingWebAccessibleResources(
    compatibilityReport,
    missingWebAccessibleResources,
  );

  const processedCssContents = {};
  for (const [cssPath, cssContent] of Object.entries(cssContents)) {
    if (!extensionRoot) {
      processedCssContents[cssPath] = cssContent;
      continue;
    }
    const absoluteCssPath = await assetGenerator.validateAssetPath(
      cssPath,
      extensionRoot,
    );
    processedCssContents[cssPath] =
      await assetGenerator.processAssetRecursively(
        cssContent,
        absoluteCssPath,
        "CSS",
      );
  }

  const extensionCssString = prepareCssDataString(processedCssContents);

  const injectedManifestString = JSON.stringify(parsedManifest);

  const contentScriptRegistrations = structureContentScriptRegistrations(
    parsedManifest,
    jsContents,
    cssContents,
  );

  const scriptName = parsedManifest.name || "Converted Script";
  const backgroundExecutionString = buildBackgroundExecutionString(
    backgroundJsContents,
    scriptName,
  );

  const combinedExecutionLogicString =
    scriptAssembler.generateCombinedExecutionLogic(
      contentScriptRegistrations,
      scriptName,
    );

  const polyfillString = await generateBuildPolyfillString(
    target,
    assetsMap,
    parsedManifest,
  );
  const optionsPolyfillString = await generateBuildPolyfillString(
    "postmessage",
    assetsMap,
    parsedManifest,
  );

  const extensionIcon = extensionRoot
    ? getIcon(parsedManifest, extensionRoot)
    : null;

  const orchestrationTemplate =
    await templateManager.getOrchestrationTemplate();

  const VERBOSE = false;
  const loggingString = VERBOSE
    ? `
  const SCRIPT_NAME = ${JSON.stringify(scriptName)};
  let lastTime = performance.now();
  const __timeWrap = (func) => (...args) => {
    const now = performance.now();
    if (now - lastTime > 100){
      lastTime = performance.now();
    }
    func(...args);
    console.log(\`\${now - lastTime}ms\`);
    lastTime = performance.now();
    return func(...args);
  };
  const _log = __timeWrap((...args) => console.log(\`[\${typeof SCRIPT_NAME === 'string' ? SCRIPT_NAME : '[USERSCRIPT_CONVERTED]'}]\`, ...args));
  const _warn = __timeWrap((...args) => console.warn(\`[\${typeof SCRIPT_NAME === 'string' ? SCRIPT_NAME : '[USERSCRIPT_CONVERTED]'}]\`, ...args));
  const _error = __timeWrap((...args) => console.error(\`[\${typeof SCRIPT_NAME === 'string' ? SCRIPT_NAME : '[USERSCRIPT_CONVERTED]'}]\`, ...args));
  `
    : `
  const SCRIPT_NAME = ${JSON.stringify(scriptName)};
  const _log = (...args) => {};
  const _warn = (...args) => console.warn(\`[\${typeof SCRIPT_NAME === 'string' ? SCRIPT_NAME : '[USERSCRIPT_CONVERTED]'}]\`, ...args);
  const _error = (...args) => {
    let e = args[0];
    console.error(\`[\${typeof SCRIPT_NAME === 'string' ? SCRIPT_NAME : '[USERSCRIPT_CONVERTED]'}]\`, ...args);
  }
  `;
  const replacements = {
    "{{SCRIPT_NAME}}": JSON.stringify(scriptName),
    "{{INJECTED_MANIFEST}}": injectedManifestString,
    "{{EXTENSION_CSS_DATA}}": extensionCssString, // Pass the actual CSS data object literal
    "{{CONVERT_MATCH_PATTERN_FUNCTION_STRING}}":
      convertMatchPatternToRegExpString.toString(),
    "{{CONVERT_MATCH_PATTERN_TO_REGEXP_FUNCTION}}":
      convertMatchPatternToRegExp.toString(),
    "{{COMBINED_EXECUTION_LOGIC}}": combinedExecutionLogicString,
    "{{OPTIONS_PAGE_PATH}}": optionsPagePath
      ? JSON.stringify(optionsPagePath)
      : "null",
    "{{POPUP_PAGE_PATH}}": popupPagePath
      ? JSON.stringify(popupPagePath)
      : "null",
    "{{EXTENSION_ICON}}": extensionIcon
      ? JSON.stringify(extensionIcon)
      : "null",
    "{{UNIFIED_POLYFILL_FOR_IFRAME}}": JSON.stringify(optionsPolyfillString),
    "{{LOCALE}}": JSON.stringify(locale?.__data || {}),
    "{{USED_LOCALE}}": JSON.stringify(locale?.__locale || "en"),
  };

  // Replace placeholders in one pass. A callback keeps `$` sequences literal,
  // and the single pass prevents extension source containing `{{...}}` from
  // being interpreted as another orchestration placeholder.
  const placeholderPattern = new RegExp(
    Object.keys(replacements)
      .map((placeholder) =>
        placeholder.replace(/[-\/\\^$*+?.()|[\]{}]/g, "\\$&"),
      )
      .join("|"),
    "g",
  );
  const orchestrationLogic = orchestrationTemplate.replace(
    placeholderPattern,
    (placeholder) => String(replacements[placeholder]),
  );

  const compatibilityString = compatibilityReport
    ? `
    // Static conversion capability report. The CLI can also write this as JSON.
    const TO_USERSCRIPT_COMPATIBILITY_REPORT = Object.freeze(${JSON.stringify(
      compatibilityReport,
    )});
    if (TO_USERSCRIPT_COMPATIBILITY_REPORT.viability !== "compatible") {
      _warn(
        "Conversion compatibility: " +
          TO_USERSCRIPT_COMPATIBILITY_REPORT.viability +
          " for " +
          TO_USERSCRIPT_COMPATIBILITY_REPORT.profile,
        TO_USERSCRIPT_COMPATIBILITY_REPORT.findings.filter(
          (finding) => finding.required &&
            (finding.status === "partial" || finding.status === "unsupported"),
        ),
      );
    }
  `
    : "";

  const securityBootstrapString = `
    const TO_USERSCRIPT_CHANNEL_TOKEN = (() => {
      if (
        typeof crypto === "undefined" ||
        typeof crypto.getRandomValues !== "function"
      ) {
        throw new Error("Secure browser randomness is required for the converted extension bridge");
      }
      const bytes = new Uint8Array(32);
      crypto.getRandomValues(bytes);
      return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
    })();
  `;

  const startupGuardString = scriptAssembler.generateStartupGuard(
    parsedManifest._id,
  );

  let finalScript = [
    metadataBlock,
    "(function() {",
    startupGuardString,
    "    // - Logging",
    loggingString,
    compatibilityString,
    securityBootstrapString,
    "    // - Unified Polyfill",
    polyfillString,
    "   // - Background Script Environment",
    backgroundExecutionString,
    "",
    "    // - Orchestration Logic",
    orchestrationLogic,
    "",
    "})();",
  ].join("\n");

  return finalScript;
}

module.exports = { buildUserScript, structureContentScriptRegistrations };
