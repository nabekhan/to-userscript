const fs = require("fs").promises;
const path = require("path");
const crypto = require("crypto");

function normalizeWriteOptions(options) {
  if (typeof options === "string") {
    return {
      force: false,
      mode: 0o600,
      writeOptions: options,
    };
  }

  const { force = false, mode = 0o600, ...writeOptions } = options || {};
  if (typeof force !== "boolean") {
    throw new TypeError("force must be a boolean");
  }

  return {
    force,
    mode,
    writeOptions,
  };
}

/**
 * Atomically publishes a complete adjacent temporary file.
 *
 * A hard link provides no-replace semantics when force is false: unlike
 * rename(), it fails with EEXIST if another writer won the destination race.
 * The caller retains ownership of temporaryPath and must unlink it in a
 * finally block. Keeping the temporary file adjacent to the destination makes
 * both link() and rename() operate on the same filesystem.
 */
async function publishFileAtomic(
  temporaryPath,
  destinationPath,
  { force = false } = {},
) {
  if (typeof force !== "boolean") {
    throw new TypeError("force must be a boolean");
  }

  if (force) {
    await fs.rename(temporaryPath, destinationPath);
    return;
  }

  try {
    await fs.link(temporaryPath, destinationPath);
  } catch (error) {
    if (error.code === "EEXIST") {
      const collisionError = new Error(
        `Destination already exists: ${destinationPath}`,
        { cause: error },
      );
      collisionError.code = "EEXIST";
      collisionError.path = destinationPath;
      throw collisionError;
    }
    throw error;
  }
}

async function writeFileAtomic(filePath, data, options = "utf8") {
  const { force, mode, writeOptions } = normalizeWriteOptions(options);
  const directory = path.dirname(filePath);
  await fs.mkdir(directory, { recursive: true });
  const temporaryPath = path.join(
    directory,
    `.to-userscript-${path.basename(filePath)}-${crypto.randomUUID()}.tmp`,
  );
  let handle;

  try {
    handle = await fs.open(temporaryPath, "wx", mode);
    await handle.writeFile(data, writeOptions);
    await handle.sync();
    await handle.close();
    handle = null;
    await publishFileAtomic(temporaryPath, filePath, { force });
  } finally {
    await handle?.close().catch(() => {});
    await fs.unlink(temporaryPath).catch(() => {});
  }
}

module.exports = { publishFileAtomic, writeFileAtomic };
