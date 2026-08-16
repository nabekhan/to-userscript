const crypto = require("node:crypto");
const fs = require("node:fs/promises");
const path = require("node:path");

const repositoryRoot = path.resolve(__dirname, "../../..");
const corpusConfigurationPath = path.join(
  repositoryRoot,
  "tests/corpus/apps.json",
);
const corpusSourceRoot = path.join(
  repositoryRoot,
  "tests/corpus/.cache/sources",
);
const defaultArtifactRoot = path.join(
  repositoryRoot,
  "test-results/browser-ui-artifacts",
);

function sha256(contents) {
  return crypto.createHash("sha256").update(contents).digest("hex");
}

async function readCorpusApp(appId) {
  const configuration = JSON.parse(
    await fs.readFile(corpusConfigurationPath, "utf8"),
  );
  const app = configuration.apps.find((candidate) => candidate.id === appId);
  if (!app) throw new Error(`Unknown corpus application: ${appId}`);
  if (!app.archive?.url || !app.archive?.fileName || !app.archive?.sha256) {
    throw new Error(
      `Corpus application ${appId} does not declare a pinned archive`,
    );
  }
  return app;
}

function archivePathFor(app) {
  return path.join(corpusSourceRoot, app.id, "downloads", app.archive.fileName);
}

async function readVerifiedArchive(app) {
  const archivePath = archivePathFor(app);
  const contents = await fs.readFile(archivePath);
  const actualSha256 = sha256(contents);
  if (actualSha256 !== app.archive.sha256) {
    throw new Error(
      `Cached checksum mismatch for ${app.archive.fileName}: expected ${app.archive.sha256}, received ${actualSha256}`,
    );
  }
  return { archivePath, contents, sha256: actualSha256 };
}

async function ensurePinnedCorpusArchive(appId, options = {}) {
  const app = await readCorpusApp(appId);
  try {
    const verified = await readVerifiedArchive(app);
    return { app, ...verified, cache: "hit" };
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    if (options.offline) {
      throw new Error(`Offline cache miss for ${app.archive.fileName}`, {
        cause: error,
      });
    }
  }

  const archivePath = archivePathFor(app);
  await fs.mkdir(path.dirname(archivePath), { recursive: true });
  const response = await fetch(app.archive.url, {
    redirect: "follow",
    signal: AbortSignal.timeout(120_000),
    headers: { "User-Agent": "to-userscript-browser-ui-runtime-test/1" },
  });
  if (!response.ok) {
    throw new Error(
      `Download failed for ${app.archive.url}: ${response.status} ${response.statusText}`,
    );
  }
  const contents = Buffer.from(await response.arrayBuffer());
  const actualSha256 = sha256(contents);
  if (actualSha256 !== app.archive.sha256) {
    throw new Error(
      `Downloaded checksum mismatch for ${app.archive.fileName}: expected ${app.archive.sha256}, received ${actualSha256}`,
    );
  }

  const temporaryPath = `${archivePath}.${process.pid}.${crypto.randomUUID()}.tmp`;
  try {
    await fs.writeFile(temporaryPath, contents, { flag: "wx" });
    await fs.rename(temporaryPath, archivePath);
  } finally {
    await fs.unlink(temporaryPath).catch(() => {});
  }
  return {
    app,
    archivePath,
    contents,
    sha256: actualSha256,
    cache: "downloaded",
  };
}

function artifactPaths(appId, artifactRoot = defaultArtifactRoot) {
  const root = path.join(artifactRoot, appId);
  return {
    root,
    userscript: path.join(root, "downloaded.user.js"),
    report: path.join(root, "downloaded.compatibility.json"),
    receipt: path.join(root, "receipt.json"),
  };
}

async function saveDownload(download, destination) {
  const failure = await download.failure();
  if (failure) throw new Error(`Browser download failed: ${failure}`);
  await download.saveAs(destination);
  return {
    suggestedFilename: download.suggestedFilename(),
    contents: await fs.readFile(destination),
  };
}

async function convertPinnedArchiveThroughBrowserUi({
  page,
  appId,
  webUrl,
  artifactRoot = defaultArtifactRoot,
  offline = false,
}) {
  const source = await ensurePinnedCorpusArchive(appId, { offline });
  const paths = artifactPaths(appId, artifactRoot);
  await fs.rm(paths.root, { recursive: true, force: true });
  await fs.mkdir(paths.root, { recursive: true });

  const pageUrl = new URL(webUrl).href;
  await page.goto(pageUrl, { waitUntil: "domcontentloaded" });
  await page.locator("#archive-input").setInputFiles(source.archivePath);
  await page.locator("#results-panel").waitFor({
    state: "visible",
    timeout: 120_000,
  });

  const reportDownloadPromise = page.waitForEvent("download");
  await page.locator("#download-report").click();
  const reportDownload = await reportDownloadPromise;
  const savedReport = await saveDownload(reportDownload, paths.report);
  const report = JSON.parse(savedReport.contents.toString("utf8"));

  const userscriptDownloadPromise = page.waitForEvent("download");
  await page.locator("#download-script").click();
  const userscriptDownload = await userscriptDownloadPromise;
  const savedUserscript = await saveDownload(
    userscriptDownload,
    paths.userscript,
  );

  const receipt = {
    schemaVersion: 1,
    appId,
    webUrl: pageUrl,
    source: {
      fileName: source.app.archive.fileName,
      url: source.app.archive.url,
      sha256: source.sha256,
      bytes: source.contents.byteLength,
      cache: source.cache,
    },
    downloads: {
      userscript: {
        suggestedFilename: savedUserscript.suggestedFilename,
        sha256: sha256(savedUserscript.contents),
        bytes: savedUserscript.contents.byteLength,
      },
      report: {
        suggestedFilename: savedReport.suggestedFilename,
        sha256: sha256(savedReport.contents),
        bytes: savedReport.contents.byteLength,
      },
    },
    report: {
      target: report.target,
      extension: report.extension,
      viability: report.compatibility?.viability,
      blockers: (report.compatibility?.findings || [])
        .filter(
          (finding) => finding.required && finding.status === "unsupported",
        )
        .map((finding) => finding.capability)
        .sort(),
    },
  };
  await fs.writeFile(paths.receipt, `${JSON.stringify(receipt, null, 2)}\n`);
  return {
    app: source.app,
    paths,
    receipt,
    report,
    userscript: savedUserscript.contents.toString("utf8"),
  };
}

async function readBrowserUiArtifact(
  appId,
  artifactRoot = defaultArtifactRoot,
) {
  const paths = artifactPaths(appId, artifactRoot);
  const [userscript, reportText, receiptText] = await Promise.all([
    fs.readFile(paths.userscript, "utf8"),
    fs.readFile(paths.report, "utf8"),
    fs.readFile(paths.receipt, "utf8"),
  ]);
  const receipt = JSON.parse(receiptText);
  if (sha256(Buffer.from(userscript)) !== receipt.downloads.userscript.sha256) {
    throw new Error(`Downloaded userscript checksum changed for ${appId}`);
  }
  if (sha256(Buffer.from(reportText)) !== receipt.downloads.report.sha256) {
    throw new Error(`Downloaded report checksum changed for ${appId}`);
  }
  return {
    paths,
    userscript,
    report: JSON.parse(reportText),
    receipt,
  };
}

module.exports = {
  artifactPaths,
  convertPinnedArchiveThroughBrowserUi,
  defaultArtifactRoot,
  ensurePinnedCorpusArchive,
  readBrowserUiArtifact,
};
