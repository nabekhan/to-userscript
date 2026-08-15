const fs = require("fs").promises;
const path = require("path");
const debug = require("debug")("to-userscript:convert");
const { parseManifest } = require("./manifestParser");
const {
  readScriptsAndStyles,
  readBackgroundScripts,
} = require("./resourceProcessor");
const { getRequiredGmGrants } = require("./abstractionLayer");
const { generateMetadata } = require("./metadataGenerator");
const { buildUserScript } = require("./outputBuilder");
const { normalizePath } = require("./utils");
const { getLocalizedName, getLocalizedDescription } = require("./locales");
const { analyzeCapabilities } = require("./capabilityAnalyzer");
const { writeFileAtomic } = require("./atomicWrite");

const GRANT_ANALYSIS_EXTENSIONS = new Set([
  ".js",
  ".mjs",
  ".cjs",
  ".html",
  ".htm",
]);

async function collectGrantAnalysisSources(extensionRoot, excludedPaths = []) {
  const excluded = new Set(
    excludedPaths.filter(Boolean).map((filePath) => path.resolve(filePath)),
  );
  const sources = {};
  const directories = [extensionRoot];

  while (directories.length > 0) {
    const directory = directories.pop();
    const entries = await fs.readdir(directory, { withFileTypes: true });
    entries.sort((left, right) => left.name.localeCompare(right.name));
    for (const entry of entries) {
      const absolutePath = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        directories.push(absolutePath);
      } else if (
        entry.isFile() &&
        !excluded.has(path.resolve(absolutePath)) &&
        GRANT_ANALYSIS_EXTENSIONS.has(path.extname(entry.name).toLowerCase())
      ) {
        const relativePath = normalizePath(
          path.relative(extensionRoot, absolutePath),
        );
        sources[relativePath] = await fs.readFile(absolutePath, "utf8");
      }
    }
  }

  return sources;
}

/**
 * Converts a browser extension to a userscript or vanilla JS file.
 * This is the CLI-independent library entry point. It reads packaged files
 * and atomically writes the requested artifact/report, so it is not a pure
 * function.
 *
 * @param {Object} config - Configuration object
 * @param {string} config.inputDir - Absolute path to the extension directory
 * @param {string} config.outputFile - Absolute path for the output file
 * @param {string} [config.target='userscript'] - Build target ('userscript' or 'vanilla')
 * @param {string} [config.locale] - Preferred locale for extension name/description
 * @param {string} [config.ignoredAssets] - Comma-separated asset extensions to ignore
 * @returns {Promise<Object>} Result object with success status and details
 */
async function convertExtension(config) {
  const {
    inputDir,
    outputFile,
    target = "userscript",
    profile = "quoid",
    locale: preferredLocale,
    ignoredAssets,
    compatibilityReportFile,
    failOnBlocked = false,
    force = false,
  } = config;

  // Validate configuration
  if (!inputDir || typeof inputDir !== "string") {
    throw new Error("config.inputDir must be a non-empty string");
  }

  if (!outputFile || typeof outputFile !== "string") {
    throw new Error("config.outputFile must be a non-empty string");
  }

  if (!["userscript", "vanilla"].includes(target)) {
    throw new Error('config.target must be "userscript" or "vanilla"');
  }

  if (typeof force !== "boolean") {
    throw new TypeError("config.force must be a boolean");
  }

  // Normalize paths
  const normalizedInputDir = normalizePath(path.resolve(inputDir));
  const normalizedOutputFile = normalizePath(path.resolve(outputFile));
  let normalizedReportFile = null;
  if (compatibilityReportFile !== undefined) {
    if (
      typeof compatibilityReportFile !== "string" ||
      compatibilityReportFile.trim().length === 0
    ) {
      throw new TypeError(
        "config.compatibilityReportFile must be a non-empty string",
      );
    }
    normalizedReportFile = normalizePath(path.resolve(compatibilityReportFile));
    if (normalizedReportFile === normalizedOutputFile) {
      throw new Error(
        "Compatibility report path must differ from the userscript output path",
      );
    }
  }
  const manifestPath = path.join(normalizedInputDir, "manifest.json");

  try {
    debug("Starting conversion: %s target", target);
    debug("Input directory: %s", normalizedInputDir);
    debug("Output file: %s", normalizedOutputFile);

    if (preferredLocale) {
      debug("Preferred locale: %s", preferredLocale);
    }

    if (ignoredAssets) {
      debug("Ignored asset extensions: %s", ignoredAssets);
    }

    // Verify input directory exists and is accessible
    try {
      const stats = await fs.stat(normalizedInputDir);
      if (!stats.isDirectory()) {
        throw new Error(`Input path is not a directory: ${normalizedInputDir}`);
      }
    } catch (error) {
      if (error.code === "ENOENT") {
        throw new Error(`Input directory not found: ${normalizedInputDir}`);
      }
      throw new Error(
        `Cannot access input directory: ${normalizedInputDir} - ${error.message}`,
      );
    }

    // Parse manifest with preferred locale
    debug("Parsing manifest: %s", manifestPath);
    const manifestResult = await parseManifest(manifestPath, preferredLocale);
    if (!manifestResult) {
      throw new Error("Failed to parse manifest.json");
    }

    const { parsedManifest, locale } = manifestResult;

    if (!parsedManifest) {
      throw new Error("Manifest parsing returned null");
    }

    const localizedName = getLocalizedName(parsedManifest, locale);
    const localizedDescription = getLocalizedDescription(
      parsedManifest,
      locale,
    );

    debug("Manifest parsed: %s v%s", localizedName, parsedManifest.version);

    if (localizedDescription) {
      debug("Description: %s", localizedDescription);
    }

    // Validate content scripts
    const contentScriptConfigs = parsedManifest.content_scripts || [];
    if (contentScriptConfigs.length === 0) {
      debug(
        "Warning: No content scripts found in manifest. Output might be empty or non-functional.",
      );
    }

    // Process resources
    debug("Processing content scripts and styles...");
    const resourceResult = await readScriptsAndStyles(
      normalizedInputDir,
      contentScriptConfigs,
    );

    if (!resourceResult) {
      throw new Error("Failed to read scripts and styles");
    }

    const { jsContents, cssContents } = resourceResult;

    debug(
      "Processed %d JS file(s) and %d CSS file(s)",
      Object.keys(jsContents).length,
      Object.keys(cssContents).length,
    );

    // Process background scripts
    const backgroundScriptsList = parsedManifest.background?.service_worker
      ? [parsedManifest.background.service_worker]
      : parsedManifest.background?.scripts || [];

    const backgroundJsContents = await readBackgroundScripts(
      normalizedInputDir,
      backgroundScriptsList,
    );

    if (backgroundScriptsList.length > 0) {
      debug(
        "Processed %d background script(s)",
        Object.keys(backgroundJsContents).length,
      );
    }

    const compatibilityReport =
      target === "userscript"
        ? analyzeCapabilities(parsedManifest, {
            ...jsContents,
            ...backgroundJsContents,
          })
        : null;

    if (failOnBlocked && compatibilityReport?.viability === "blocked") {
      const blockers = compatibilityReport.findings
        .filter(
          (finding) => finding.required && finding.status === "unsupported",
        )
        .map((finding) => finding.capability)
        .join(", ");
      throw new Error(
        `Compatibility analysis blocked conversion for ${profile}: ${blockers}`,
      );
    }

    // Generate metadata (for userscript target)
    let metadataBlock = "";
    if (target === "userscript") {
      debug("Generating userscript metadata...");
      const grantAnalysisSources = await collectGrantAnalysisSources(
        normalizedInputDir,
        [normalizedOutputFile, normalizedReportFile],
      );
      const requiredGmGrants = getRequiredGmGrants(
        target,
        profile,
        parsedManifest,
        {
          ...grantAnalysisSources,
          ...jsContents,
          ...backgroundJsContents,
        },
      );
      metadataBlock = generateMetadata(
        parsedManifest,
        requiredGmGrants,
        normalizedInputDir,
        profile,
      );
    }

    // Build final script
    debug("Building final script...");
    const finalScriptContent = await buildUserScript({
      metadataBlock,
      jsContents,
      cssContents,
      parsedManifest,
      backgroundJsContents,
      extensionRoot: normalizedInputDir,
      locale,
      target,
      ignoredAssets, // Pass ignored assets to buildUserScript
      compatibilityReport,
    });

    // Publish complete artifacts atomically so a failed write never leaves a
    // truncated userscript that still looks installable.
    debug("Writing output to: %s", normalizedOutputFile);
    await writeFileAtomic(normalizedOutputFile, finalScriptContent, {
      encoding: "utf8",
      force,
    });

    if (normalizedReportFile && compatibilityReport) {
      await writeFileAtomic(
        normalizedReportFile,
        `${JSON.stringify(compatibilityReport, null, 2)}\n`,
        { encoding: "utf8", force },
      );
    }

    // Get file stats for response
    const outputStats = await fs.stat(normalizedOutputFile);

    debug("Conversion completed successfully!");

    return {
      success: true,
      outputFile: normalizedOutputFile,
      target,
      profile: target === "userscript" ? profile : null,
      compatibility: compatibilityReport,
      compatibilityReportFile: normalizedReportFile,
      extension: {
        name: localizedName,
        version: parsedManifest.version,
        description: localizedDescription,
      },
      stats: {
        jsFiles: Object.keys(jsContents).length,
        cssFiles: Object.keys(cssContents).length,
        backgroundScripts: Object.keys(backgroundJsContents).length,
        outputSize: outputStats.size,
      },
      warnings: (compatibilityReport?.findings || [])
        .filter(
          (finding) =>
            finding.required &&
            (finding.status === "partial" || finding.status === "unsupported"),
        )
        .map(
          (finding) =>
            `${finding.status}: ${finding.capability} — ${finding.description}`,
        ),
    };
  } catch (error) {
    debug("Conversion failed: %s", error.message);

    // Re-throw with additional context but preserve original error
    const enhancedError = new Error(
      `Extension conversion failed: ${error.message}`,
    );
    enhancedError.originalError = error;
    enhancedError.inputDir = normalizedInputDir;
    enhancedError.outputFile = normalizedOutputFile;
    enhancedError.target = target;

    throw enhancedError;
  }
}

module.exports = {
  collectGrantAnalysisSources,
  convertExtension,
};
