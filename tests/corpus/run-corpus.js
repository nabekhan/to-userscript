#!/usr/bin/env node

const crypto = require("node:crypto");
const fs = require("node:fs/promises");
const path = require("node:path");
const vm = require("node:vm");
const { performance } = require("node:perf_hooks");
const { convertExtension } = require("../../src/convert");
const { analyzeCapabilities } = require("../../src/capabilityAnalyzer");
const { parseManifest } = require("../../src/manifestParser");
const { extractZip } = require("../../src/cli/unpack");
const { resolveContainedFile } = require("../../src/pathSafety");

const REPOSITORY_ROOT = path.resolve(__dirname, "../..");
const CONFIG_PATH = path.join(__dirname, "apps.json");
const RESULT_ROOT = path.join(REPOSITORY_ROOT, "test-results", "corpus");
const LOCAL_ROOT = path.join(__dirname, ".cache");
const CACHE_ROOT = path.join(LOCAL_ROOT, "sources");
const OUTPUT_ROOT = path.join(LOCAL_ROOT, "output");
const REPORT_ROOT = path.join(LOCAL_ROOT, "reports");
const SUMMARY_PATH = path.join(RESULT_ROOT, "summary.json");
const PROFILES = ["quoid"];

function parseArguments(argv) {
  const options = {
    appIds: new Set(),
    offline: false,
    refresh: false,
    help: false,
  };

  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "--offline") {
      options.offline = true;
    } else if (argument === "--refresh") {
      options.refresh = true;
    } else if (argument === "--help" || argument === "-h") {
      options.help = true;
    } else if (argument === "--app") {
      const value = argv[index + 1];
      if (!value) throw new Error("--app requires an application id");
      value
        .split(",")
        .filter(Boolean)
        .forEach((id) => options.appIds.add(id));
      index += 1;
    } else if (argument.startsWith("--app=")) {
      argument
        .slice("--app=".length)
        .split(",")
        .filter(Boolean)
        .forEach((id) => options.appIds.add(id));
    } else {
      throw new Error(`Unknown argument: ${argument}`);
    }
  }

  return options;
}

function printHelp() {
  process.stdout.write(`Usage: node tests/corpus/run-corpus.js [options]

Options:
  --app <id[,id]>  Run only selected corpus applications (repeatable)
  --offline        Require every remote artifact to exist in the verified cache
  --refresh        Re-download and re-prepare selected remote applications
  -h, --help       Show this help

Third-party archives, prepared trees, userscripts, and reports stay under:
  tests/corpus/.cache/

The run summary is written to:
  test-results/corpus/summary.json
`);
}

function resolveWithin(root, relativePath) {
  const rootPath = path.resolve(root);
  const targetPath = path.resolve(rootPath, relativePath);
  const relative = path.relative(rootPath, targetPath);
  if (
    relative === ".." ||
    relative.startsWith(`..${path.sep}`) ||
    path.isAbsolute(relative)
  ) {
    throw new Error(`Path escapes corpus root: ${relativePath}`);
  }
  return targetPath;
}

async function sha256File(filePath) {
  const hash = crypto.createHash("sha256");
  const handle = await fs.open(filePath, "r");
  try {
    for await (const chunk of handle.createReadStream()) hash.update(chunk);
  } finally {
    await handle.close().catch(() => {});
  }
  return hash.digest("hex");
}

async function hashDirectory(directoryPath) {
  const hash = crypto.createHash("sha256");

  async function visit(currentPath, relativePath = "") {
    const entries = await fs.readdir(currentPath, { withFileTypes: true });
    entries.sort((left, right) => left.name.localeCompare(right.name));

    for (const entry of entries) {
      const childRelative = relativePath
        ? path.posix.join(relativePath, entry.name)
        : entry.name;
      const childPath = path.join(currentPath, entry.name);
      if (entry.isDirectory()) {
        hash.update(`directory\0${childRelative}\0`);
        await visit(childPath, childRelative);
      } else if (entry.isFile()) {
        hash.update(`file\0${childRelative}\0`);
        hash.update(await fs.readFile(childPath));
        hash.update("\0");
      } else {
        throw new Error(`Unsupported fixture entry: ${childRelative}`);
      }
    }
  }

  await visit(directoryPath);
  return hash.digest("hex");
}

async function fileExists(filePath) {
  try {
    await fs.access(filePath);
    return true;
  } catch (error) {
    if (error.code === "ENOENT") return false;
    throw error;
  }
}

async function downloadVerified(asset, destination, options) {
  await fs.mkdir(path.dirname(destination), { recursive: true });

  if (await fileExists(destination)) {
    const cachedSha256 = await sha256File(destination);
    if (cachedSha256 === asset.sha256) {
      const stats = await fs.stat(destination);
      return {
        path: destination,
        sha256: cachedSha256,
        bytes: stats.size,
        cache: "hit",
      };
    }

    if (options.offline) {
      throw new Error(
        `Cached checksum mismatch for ${asset.fileName}: expected ${asset.sha256}, received ${cachedSha256}`,
      );
    }
    await fs.unlink(destination);
  } else if (options.offline) {
    throw new Error(`Offline cache miss for ${asset.fileName}`);
  }

  const temporaryPath = `${destination}.${process.pid}.${crypto.randomUUID()}.tmp`;
  try {
    const response = await fetch(asset.url, {
      redirect: "follow",
      signal: AbortSignal.timeout(120_000),
      headers: {
        "User-Agent": "to-userscript-local-corpus/1",
      },
    });
    if (!response.ok) {
      throw new Error(
        `Download failed for ${asset.url}: ${response.status} ${response.statusText}`,
      );
    }

    const contents = Buffer.from(await response.arrayBuffer());
    await fs.writeFile(temporaryPath, contents, { flag: "wx" });
    const actualSha256 = crypto
      .createHash("sha256")
      .update(contents)
      .digest("hex");
    if (actualSha256 !== asset.sha256) {
      throw new Error(
        `Downloaded checksum mismatch for ${asset.fileName}: expected ${asset.sha256}, received ${actualSha256}`,
      );
    }

    await fs.rename(temporaryPath, destination);
    return {
      path: destination,
      sha256: actualSha256,
      bytes: contents.length,
      cache: "downloaded",
    };
  } finally {
    await fs.unlink(temporaryPath).catch(() => {});
  }
}

async function prepareLocalApplication(app) {
  const extensionRoot = resolveWithin(REPOSITORY_ROOT, app.extensionRoot);
  await fs.access(path.join(extensionRoot, "manifest.json"));
  const sourceSha256 = await hashDirectory(extensionRoot);
  return {
    extensionRoot,
    source: {
      type: "local-fixture",
      sha256: sourceSha256,
      cache: "not-applicable",
    },
    preparation: "ready",
  };
}

function preparationFingerprint(app) {
  return {
    schemaVersion: 1,
    archiveSha256: app.archive.sha256,
    dependencies: (app.dependencies || []).map((dependency) => ({
      name: dependency.name,
      sha256: dependency.sha256,
      to: dependency.to,
    })),
    copies: app.copies || [],
    extensionSubdir: app.extensionSubdir,
  };
}

async function prepareRemoteApplication(app, options) {
  const applicationCache = resolveWithin(CACHE_ROOT, app.id);
  const downloadsRoot = path.join(applicationCache, "downloads");
  const preparedRoot = path.join(applicationCache, "prepared");
  const markerPath = path.join(applicationCache, "prepared.json");

  if (options.refresh) {
    await fs.rm(applicationCache, { recursive: true, force: true });
  }

  const archivePath = path.join(downloadsRoot, app.archive.fileName);
  const archive = await downloadVerified(app.archive, archivePath, options);
  const dependencies = [];
  for (const dependency of app.dependencies || []) {
    const dependencyPath = path.join(downloadsRoot, dependency.fileName);
    dependencies.push({
      config: dependency,
      result: await downloadVerified(dependency, dependencyPath, options),
    });
  }

  const expectedFingerprint = preparationFingerprint(app);
  let preparedFromCache = false;
  let preparedSha256 = null;
  try {
    const marker = JSON.parse(await fs.readFile(markerPath, "utf8"));
    const extensionRoot = resolveWithin(preparedRoot, app.extensionSubdir);
    if (
      JSON.stringify(marker.configuration) ===
        JSON.stringify(expectedFingerprint) &&
      (await fileExists(path.join(extensionRoot, "manifest.json")))
    ) {
      preparedSha256 = await hashDirectory(extensionRoot);
      preparedFromCache = preparedSha256 === marker.preparedSha256;
    }
  } catch (error) {
    if (error.code !== "ENOENT" && !(error instanceof SyntaxError)) throw error;
  }

  if (!preparedFromCache) {
    await fs.rm(preparedRoot, { recursive: true, force: true });
    await fs.mkdir(preparedRoot, { recursive: true });
    await extractZip(archive.path, preparedRoot);

    for (const copy of app.copies || []) {
      const sourcePath = resolveWithin(preparedRoot, copy.from);
      const destinationPath = resolveWithin(preparedRoot, copy.to);
      await fs.mkdir(path.dirname(destinationPath), { recursive: true });
      await fs.copyFile(sourcePath, destinationPath);
    }

    for (const dependency of dependencies) {
      const destinationPath = resolveWithin(preparedRoot, dependency.config.to);
      await fs.mkdir(path.dirname(destinationPath), { recursive: true });
      await fs.copyFile(dependency.result.path, destinationPath);
    }

    const extensionRoot = resolveWithin(preparedRoot, app.extensionSubdir);
    preparedSha256 = await hashDirectory(extensionRoot);
    await fs.writeFile(
      markerPath,
      `${JSON.stringify(
        {
          configuration: expectedFingerprint,
          preparedSha256,
        },
        null,
        2,
      )}\n`,
      "utf8",
    );
  }

  const extensionRoot = resolveWithin(preparedRoot, app.extensionSubdir);
  await fs.access(path.join(extensionRoot, "manifest.json"));
  return {
    extensionRoot,
    source: {
      type: app.provenance.artifact,
      url: app.archive.url,
      sha256: archive.sha256,
      bytes: archive.bytes,
      cache: archive.cache,
      preparedSha256,
      dependencies: dependencies.map(({ config, result }) => ({
        name: config.name,
        sha256: result.sha256,
        bytes: result.bytes,
        cache: result.cache,
      })),
    },
    preparation: preparedFromCache ? "verified-cache" : "prepared",
  };
}

async function loadReferencedJavaScript(extensionRoot, manifest) {
  const relativePaths = new Set();
  for (const registration of manifest.content_scripts || []) {
    for (const scriptPath of registration.js || [])
      relativePaths.add(scriptPath);
  }
  if (manifest.background?.service_worker) {
    relativePaths.add(manifest.background.service_worker);
  }
  for (const scriptPath of manifest.background?.scripts || []) {
    relativePaths.add(scriptPath);
  }

  const sources = {};
  const errors = [];
  let totalBytes = 0;
  for (const relativePath of [...relativePaths].sort()) {
    try {
      // WebExtension resource references may begin with exactly one `/`,
      // which means the extension root rather than the host filesystem root.
      // Use the production resolver so corpus source analysis enforces the
      // same traversal, URL, slash, and symlink rules as conversion.
      const absolutePath = await resolveContainedFile(
        extensionRoot,
        relativePath,
        { rootRelative: relativePath.startsWith("/") },
      );
      const contents = await fs.readFile(absolutePath, "utf8");
      sources[relativePath] = contents;
      totalBytes += Buffer.byteLength(contents);
    } catch (error) {
      errors.push({ path: relativePath, error: error.message });
    }
  }

  return {
    sources,
    errors,
    files: Object.keys(sources).length,
    bytes: totalBytes,
  };
}

function compatibilitySummary(report) {
  return {
    viability: report.viability,
    counts: {
      supported: report.summary.supported,
      polyfilled: report.summary.polyfilled,
      partial: report.summary.partial,
      unsupported: report.summary.unsupported,
      total: report.summary.total,
      required: report.summary.required,
    },
    blockers: report.findings
      .filter((finding) => finding.required && finding.status === "unsupported")
      .map((finding) => finding.capability)
      .sort(),
    degraded: report.findings
      .filter((finding) => finding.required && finding.status === "partial")
      .map((finding) => finding.capability)
      .sort(),
  };
}

function normalizedError(error) {
  const messages = [];
  const seen = new Set();
  let current = error;
  while (current && !seen.has(current)) {
    seen.add(current);
    const message = String(current.message || current)
      .replaceAll(LOCAL_ROOT, "<corpus-cache>")
      .replaceAll(RESULT_ROOT, "<corpus-results>")
      .replaceAll(REPOSITORY_ROOT, "<repository>");
    if (!messages.includes(message)) messages.push(message);
    current = current.originalError || current.cause;
  }
  return messages;
}

async function runProfile(app, prepared, manifest, sourceData, profile) {
  const analysisStart = performance.now();
  const compatibility = analyzeCapabilities(
    manifest,
    sourceData.sources,
    profile,
  );
  const analysisDurationMs = Math.round(performance.now() - analysisStart);
  const applicationOutputRoot = path.join(OUTPUT_ROOT, app.id);
  const applicationReportRoot = path.join(REPORT_ROOT, app.id);
  const outputFile = path.join(applicationOutputRoot, `${profile}.user.js`);
  const reportFile = path.join(
    applicationReportRoot,
    `${profile}.compatibility.json`,
  );
  await fs.mkdir(applicationOutputRoot, { recursive: true });
  await fs.mkdir(applicationReportRoot, { recursive: true });
  await fs.unlink(outputFile).catch((error) => {
    if (error.code !== "ENOENT") throw error;
  });

  await fs.writeFile(
    reportFile,
    `${JSON.stringify(compatibility, null, 2)}\n`,
    "utf8",
  );

  const conversionStart = performance.now();
  try {
    const conversion = await convertExtension({
      inputDir: prepared.extensionRoot,
      outputFile,
      target: "userscript",
      profile,
    });
    const conversionDurationMs = Math.round(
      performance.now() - conversionStart,
    );
    const effectiveCompatibility = conversion.compatibility || compatibility;
    // Asset preparation can add conversion-time evidence (for example, stale
    // manifest web-accessible-resource declarations). Persist the same enriched
    // report that is embedded in the exact generated userscript. The initial
    // analyzer report above remains useful when conversion itself fails.
    await fs.writeFile(
      reportFile,
      `${JSON.stringify(effectiveCompatibility, null, 2)}\n`,
      "utf8",
    );
    const generated = await fs.readFile(outputFile, "utf8");
    let syntax;
    try {
      new vm.Script(generated, { filename: `${app.id}-${profile}.user.js` });
      syntax = { status: "passed" };
    } catch (error) {
      syntax = { status: "failed", errors: normalizedError(error) };
    }

    return {
      profile,
      analysisDurationMs,
      compatibility: compatibilitySummary(effectiveCompatibility),
      conversion: {
        status: "succeeded",
        durationMs: conversionDurationMs,
        outputBytes: Buffer.byteLength(generated),
        outputSha256: crypto
          .createHash("sha256")
          .update(generated)
          .digest("hex"),
        stats: conversion.stats,
        syntax,
      },
    };
  } catch (error) {
    return {
      profile,
      analysisDurationMs,
      compatibility: compatibilitySummary(compatibility),
      conversion: {
        status: "failed",
        durationMs: Math.round(performance.now() - conversionStart),
        errors: normalizedError(error),
        syntax: { status: "not-run" },
      },
    };
  }
}

async function runApplication(app, options) {
  const preparationStart = performance.now();
  let prepared;
  try {
    prepared =
      app.kind === "local"
        ? await prepareLocalApplication(app)
        : await prepareRemoteApplication(app, options);
  } catch (error) {
    return {
      id: app.id,
      name: app.name,
      sizeClass: app.sizeClass,
      provenance: app.provenance,
      preparation: {
        status: "failed",
        durationMs: Math.round(performance.now() - preparationStart),
        errors: normalizedError(error),
      },
      profiles: [],
    };
  }

  const preparationDurationMs = Math.round(
    performance.now() - preparationStart,
  );
  const manifestResult = await parseManifest(
    path.join(prepared.extensionRoot, "manifest.json"),
    "en",
  );
  if (!manifestResult?.parsedManifest) {
    throw new Error(`Failed to parse prepared manifest for ${app.id}`);
  }
  const manifest = manifestResult.parsedManifest;
  const sourceData = await loadReferencedJavaScript(
    prepared.extensionRoot,
    manifest,
  );
  const profiles = [];
  for (const profile of PROFILES) {
    profiles.push(
      await runProfile(app, prepared, manifest, sourceData, profile),
    );
  }

  return {
    id: app.id,
    name: app.name,
    sizeClass: app.sizeClass,
    provenance: app.provenance,
    source: prepared.source,
    preparation: {
      status: prepared.preparation,
      durationMs: preparationDurationMs,
      extensionRoot: path.relative(REPOSITORY_ROOT, prepared.extensionRoot),
    },
    manifest: {
      name: manifest.name,
      version: manifest.version,
      manifestVersion: manifest.manifest_version,
      referencedJavaScriptFiles: sourceData.files,
      referencedJavaScriptBytes: sourceData.bytes,
      sourceLoadErrors: sourceData.errors,
    },
    profiles,
  };
}

function printResults(summary) {
  for (const app of summary.apps) {
    if (app.preparation.status === "failed") {
      console.log(
        `${app.id}: preparation failed — ${app.preparation.errors.join(" | ")}`,
      );
      continue;
    }
    for (const profile of app.profiles) {
      const output = profile.conversion.outputBytes
        ? `${profile.conversion.outputBytes} bytes`
        : "no output";
      const blockers = profile.compatibility.blockers.length
        ? profile.compatibility.blockers.join(", ")
        : "none";
      console.log(
        `${app.id}/${profile.profile}: ${profile.compatibility.viability}; conversion ${profile.conversion.status}; syntax ${profile.conversion.syntax.status}; ${output}; ${profile.conversion.durationMs} ms; blockers: ${blockers}`,
      );
    }
  }
  console.log(
    `Corpus summary: ${path.relative(REPOSITORY_ROOT, SUMMARY_PATH)}`,
  );
}

async function main() {
  const options = parseArguments(process.argv.slice(2));
  if (options.help) {
    printHelp();
    return;
  }

  const configuration = JSON.parse(await fs.readFile(CONFIG_PATH, "utf8"));
  let applications = [...configuration.apps].sort((left, right) =>
    left.id.localeCompare(right.id),
  );
  if (options.appIds.size > 0) {
    const knownIds = new Set(applications.map((app) => app.id));
    for (const id of options.appIds) {
      if (!knownIds.has(id))
        throw new Error(`Unknown corpus application: ${id}`);
    }
    applications = applications.filter((app) => options.appIds.has(app.id));
  }

  await fs.mkdir(RESULT_ROOT, { recursive: true });
  const results = [];
  for (const app of applications) {
    console.log(`Preparing ${app.name} (${app.id})...`);
    results.push(await runApplication(app, options));
  }

  const summary = {
    schemaVersion: configuration.schemaVersion,
    environment: {
      node: process.version,
      platform: process.platform,
      architecture: process.arch,
    },
    profiles: PROFILES,
    apps: results,
  };
  // Playwright may clean its test-results directory while this opt-in corpus
  // is running, so recreate the summary parent immediately before writing.
  await fs.mkdir(RESULT_ROOT, { recursive: true });
  await fs.writeFile(
    SUMMARY_PATH,
    `${JSON.stringify(summary, null, 2)}\n`,
    "utf8",
  );
  printResults(summary);
}

if (require.main === module) {
  main().catch((error) => {
    console.error(`Corpus runner failed: ${error.stack || error.message}`);
    process.exitCode = 1;
  });
}

module.exports = {
  hashDirectory,
  parseArguments,
  resolveWithin,
};
