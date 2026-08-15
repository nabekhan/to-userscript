const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { convertExtension } = require("../../../src/convert");

const REPOSITORY_ROOT = path.resolve(__dirname, "../../..");
const CORPUS_CACHE = path.join(REPOSITORY_ROOT, "tests/corpus/.cache");
const APP_ID = "web-search-navigator";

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
        throw new Error(`Unsupported prepared-corpus entry: ${childRelative}`);
      }
    }
  }

  await visit(directoryPath);
  return hash.digest("hex");
}

async function main() {
  const configuration = JSON.parse(
    await fs.readFile(
      path.join(REPOSITORY_ROOT, "tests/corpus/apps.json"),
      "utf8",
    ),
  );
  const app = configuration.apps.find(({ id }) => id === APP_ID);
  assert(app, `Missing ${APP_ID} in tests/corpus/apps.json`);
  assert.equal(app.provenance.version, "0.5.2");
  assert.equal(
    app.provenance.commit,
    "ca5fea61533edce9b9fd0afeb15aeb59774785ea",
  );

  const applicationCache = path.join(CORPUS_CACHE, "sources", APP_ID);
  const archivePath = path.join(
    applicationCache,
    "downloads",
    app.archive.fileName,
  );
  assert.equal(
    await sha256File(archivePath),
    app.archive.sha256,
    "Pinned Web Search Navigator archive checksum changed",
  );
  for (const dependency of app.dependencies || []) {
    const dependencyPath = path.join(
      applicationCache,
      "downloads",
      dependency.fileName,
    );
    assert.equal(
      await sha256File(dependencyPath),
      dependency.sha256,
      `Pinned dependency checksum changed: ${dependency.name}`,
    );
  }

  const marker = JSON.parse(
    await fs.readFile(path.join(applicationCache, "prepared.json"), "utf8"),
  );
  const extensionRoot = path.join(
    applicationCache,
    "prepared",
    app.extensionSubdir,
  );
  assert.equal(
    await hashDirectory(extensionRoot),
    marker.preparedSha256,
    "Prepared Web Search Navigator tree is not the checksum-verified corpus tree",
  );

  const manifest = JSON.parse(
    await fs.readFile(path.join(extensionRoot, "manifest.json"), "utf8"),
  );
  assert.equal(manifest.name, "Web Search Navigator");
  assert.equal(manifest.version, "0.5.2");

  const cachedOutputPath = path.join(
    CORPUS_CACHE,
    "output",
    APP_ID,
    "quoid.user.js",
  );
  const cachedOutput = await fs.readFile(cachedOutputPath);
  const cachedReport = JSON.parse(
    await fs.readFile(
      path.join(CORPUS_CACHE, "reports", APP_ID, "quoid.compatibility.json"),
      "utf8",
    ),
  );
  const temporaryRoot = await fs.mkdtemp(
    path.join(os.tmpdir(), "to-userscript-wsn-runtime-"),
  );
  try {
    const freshOutputPath = path.join(temporaryRoot, "quoid.user.js");
    const result = await convertExtension({
      inputDir: extensionRoot,
      outputFile: freshOutputPath,
      target: "userscript",
      profile: "quoid",
    });
    assert.equal(result.extension.name, "Web Search Navigator");
    assert.equal(result.extension.version, "0.5.2");
    assert.equal(result.compatibility.viability, "blocked");
    assert.deepEqual(
      result.compatibility,
      cachedReport,
      "Cached corpus report does not match the current converter",
    );
    assert.deepEqual(
      await fs.readFile(freshOutputPath),
      cachedOutput,
      "Cached corpus output does not match the current converter",
    );
  } finally {
    await fs.rm(temporaryRoot, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
