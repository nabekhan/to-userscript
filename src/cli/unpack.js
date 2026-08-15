const nativeFs = require("fs");
const fs = nativeFs.promises;
const crypto = require("crypto");
const os = require("os");
const path = require("path");
const { Transform } = require("stream");
const { pipeline } = require("stream/promises");
const yauzl = require("yauzl");
const debug = require("debug")("to-userscript:unpacker");

const DEFAULT_ARCHIVE_LIMITS = Object.freeze({
  maxArchiveSize: 512 * 1024 * 1024,
  maxCrxHeaderSize: 16 * 1024 * 1024,
  maxCompressionRatio: 1_000,
  maxEntries: 10_000,
  maxEntrySize: 512 * 1024 * 1024,
  maxTotalSize: 1024 * 1024 * 1024,
});

function getArchiveLimits(options = {}) {
  const limits = {
    maxArchiveSize:
      options.maxArchiveSize ?? DEFAULT_ARCHIVE_LIMITS.maxArchiveSize,
    maxCrxHeaderSize:
      options.maxCrxHeaderSize ?? DEFAULT_ARCHIVE_LIMITS.maxCrxHeaderSize,
    maxCompressionRatio:
      options.maxCompressionRatio ?? DEFAULT_ARCHIVE_LIMITS.maxCompressionRatio,
    maxEntries: options.maxEntries ?? DEFAULT_ARCHIVE_LIMITS.maxEntries,
    maxEntrySize: options.maxEntrySize ?? DEFAULT_ARCHIVE_LIMITS.maxEntrySize,
    maxTotalSize: options.maxTotalSize ?? DEFAULT_ARCHIVE_LIMITS.maxTotalSize,
  };

  for (const [name, value] of Object.entries(limits)) {
    if (!Number.isSafeInteger(value) || value <= 0) {
      throw new TypeError(`${name} must be a positive safe integer`);
    }
  }

  return limits;
}

/**
 * Resolve a ZIP entry using path-component containment rather than a string
 * prefix. A prefix check considers `/tmp/output-evil` to be inside
 * `/tmp/output`, and it behaves differently for Windows-style entry names.
 */
function resolveArchiveEntryPath(destinationDir, entryName) {
  if (typeof entryName !== "string" || entryName.length === 0) {
    throw new Error("Unsafe ZIP entry path: the entry name is empty");
  }

  const portableName = entryName.replace(/\\/g, "/");
  const segments = portableName.split("/");

  if (
    portableName.includes("\0") ||
    portableName.startsWith("/") ||
    /^[a-zA-Z]:($|\/)/.test(portableName) ||
    segments.includes("..")
  ) {
    throw new Error(`Unsafe ZIP entry path: ${entryName}`);
  }

  const rootPath = path.resolve(destinationDir);
  const entryPath = path.resolve(rootPath, ...segments);
  const relativePath = path.relative(rootPath, entryPath);

  if (
    relativePath === "" ||
    relativePath === ".." ||
    relativePath.startsWith(`..${path.sep}`) ||
    path.isAbsolute(relativePath)
  ) {
    throw new Error(`Unsafe ZIP entry path: ${entryName}`);
  }

  return entryPath;
}

async function ensureSafeDirectory(rootDir, directoryPath) {
  const relativePath = path.relative(rootDir, directoryPath);

  if (
    relativePath === ".." ||
    relativePath.startsWith(`..${path.sep}`) ||
    path.isAbsolute(relativePath)
  ) {
    throw new Error(`Directory escapes extraction root: ${directoryPath}`);
  }

  let currentPath = rootDir;
  const components = relativePath ? relativePath.split(path.sep) : [];

  for (const component of components) {
    currentPath = path.join(currentPath, component);

    try {
      await fs.mkdir(currentPath);
    } catch (error) {
      if (error.code !== "EEXIST") {
        throw error;
      }
    }

    const stats = await fs.lstat(currentPath);
    if (stats.isSymbolicLink() || !stats.isDirectory()) {
      throw new Error(
        `Refusing to extract through a non-directory path: ${currentPath}`,
      );
    }
  }
}

function openEntryReadStream(zipfile, entry) {
  return new Promise((resolve, reject) => {
    zipfile.openReadStream(entry, (error, readStream) => {
      if (error) {
        reject(error);
      } else {
        resolve(readStream);
      }
    });
  });
}

async function extractFileEntry(
  zipfile,
  entry,
  entryPath,
  rootDir,
  limits,
  extractedSize,
) {
  await ensureSafeDirectory(rootDir, path.dirname(entryPath));

  const temporaryPath = path.join(
    path.dirname(entryPath),
    `.to-userscript-${path.basename(entryPath)}-${crypto.randomUUID()}.tmp`,
  );
  const readStream = await openEntryReadStream(zipfile, entry);
  const writeStream = nativeFs.createWriteStream(temporaryPath, {
    flags: "wx",
    mode: 0o600,
  });
  let entryBytes = 0;

  const sizeLimiter = new Transform({
    transform(chunk, encoding, callback) {
      entryBytes += chunk.length;

      if (entryBytes > limits.maxEntrySize) {
        callback(
          new Error(
            `ZIP entry exceeds the ${limits.maxEntrySize}-byte limit: ${entry.fileName}`,
          ),
        );
        return;
      }

      if (extractedSize + entryBytes > limits.maxTotalSize) {
        callback(
          new Error(
            `ZIP archive exceeds the ${limits.maxTotalSize}-byte extraction limit`,
          ),
        );
        return;
      }

      callback(null, chunk);
    },
  });

  let completed = false;

  try {
    await pipeline(readStream, sizeLimiter, writeStream);
    await ensureSafeDirectory(rootDir, path.dirname(entryPath));
    // Publishing with a hard link gives us no-replace semantics. `rename()`
    // overwrites an existing destination on POSIX, which lets duplicate or
    // filesystem-aliasing archive entries silently replace earlier content.
    try {
      await fs.link(temporaryPath, entryPath);
    } catch (error) {
      if (error.code === "EEXIST") {
        throw new Error(
          `ZIP entry collides with an existing extracted path: ${entry.fileName}`,
        );
      }
      throw error;
    }
    await fs.unlink(temporaryPath);
    completed = true;
    return entryBytes;
  } finally {
    if (!completed) {
      await fs.unlink(temporaryPath).catch(() => {});
    }
  }
}

async function detectArchiveType(archivePath) {
  debug("Detecting archive type for: %s", archivePath);

  const ext = path.extname(archivePath).toLowerCase();
  if ([".zip", ".xpi"].includes(ext)) {
    return "zip";
  }

  if (ext === ".crx") {
    return "crx";
  }

  // Try to detect by reading file header
  let handle;
  try {
    handle = await fs.open(archivePath, "r");
    const buffer = Buffer.alloc(8);
    await handle.read(buffer, 0, 8, 0);

    // Check for ZIP signature
    if (buffer[0] === 0x50 && buffer[1] === 0x4b) {
      debug("Detected ZIP signature");
      return "zip";
    }

    // Check for CRX signature
    if (
      buffer[0] === 0x43 &&
      buffer[1] === 0x72 &&
      buffer[2] === 0x32 &&
      buffer[3] === 0x34
    ) {
      debug("Detected CRX signature");
      return "crx";
    }
  } catch (error) {
    debug("Error reading file header: %s", error.message);
  } finally {
    await handle?.close().catch(() => {});
  }

  // Default to zip if we can't determine
  debug("Defaulting to ZIP format");
  return "zip";
}

async function extractZip(archivePath, destinationDir, options = {}) {
  debug("Extracting ZIP archive: %s -> %s", archivePath, destinationDir);

  const limits = getArchiveLimits(options);
  const archiveStats = await fs.stat(archivePath);
  if (!archiveStats.isFile()) {
    throw new Error(`ZIP input is not a file: ${archivePath}`);
  }
  if (archiveStats.size > limits.maxArchiveSize) {
    throw new Error(
      `ZIP archive exceeds the ${limits.maxArchiveSize}-byte input limit`,
    );
  }
  await fs.mkdir(destinationDir, { recursive: true });
  const rootDir = await fs.realpath(destinationDir);

  return new Promise((resolve, reject) => {
    yauzl.open(
      archivePath,
      {
        autoClose: true,
        lazyEntries: true,
        validateEntrySizes: true,
      },
      (openError, zipfile) => {
        if (openError) {
          reject(new Error(`Failed to open ZIP file: ${openError.message}`));
          return;
        }

        let settled = false;
        let entryCount = 0;
        let declaredSize = 0;
        let extractedSize = 0;
        let extractedFiles = 0;
        const entryPaths = new Set();

        const fail = (error) => {
          if (settled) return;
          settled = true;

          try {
            zipfile.close();
          } catch (closeError) {
            debug("Error closing ZIP after failure: %s", closeError.message);
          }

          reject(new Error(`ZIP extraction failed: ${error.message}`));
        };

        zipfile.once("error", fail);

        zipfile.once("end", () => {
          if (settled) return;
          settled = true;
          debug("ZIP extraction complete: %d files extracted", extractedFiles);
          resolve(destinationDir);
        });

        zipfile.on("entry", (entry) => {
          void (async () => {
            entryCount += 1;
            if (entryCount > limits.maxEntries) {
              throw new Error(
                `ZIP archive exceeds the ${limits.maxEntries}-entry limit`,
              );
            }

            if (
              !Number.isSafeInteger(entry.uncompressedSize) ||
              entry.uncompressedSize < 0
            ) {
              throw new Error(`Invalid ZIP entry size: ${entry.fileName}`);
            }

            if (
              !Number.isSafeInteger(entry.compressedSize) ||
              entry.compressedSize < 0
            ) {
              throw new Error(
                `Invalid ZIP entry compressed size: ${entry.fileName}`,
              );
            }

            if (entry.uncompressedSize > limits.maxEntrySize) {
              throw new Error(
                `ZIP entry exceeds the ${limits.maxEntrySize}-byte limit: ${entry.fileName}`,
              );
            }

            if (
              entry.uncompressedSize > 1024 * 1024 &&
              (entry.compressedSize === 0 ||
                entry.uncompressedSize / entry.compressedSize >
                  limits.maxCompressionRatio)
            ) {
              throw new Error(
                `ZIP entry has an unsafe compression ratio (limit ${limits.maxCompressionRatio}:1): ${entry.fileName}`,
              );
            }

            declaredSize += entry.uncompressedSize;
            if (declaredSize > limits.maxTotalSize) {
              throw new Error(
                `ZIP archive exceeds the ${limits.maxTotalSize}-byte extraction limit`,
              );
            }

            const entryPath = resolveArchiveEntryPath(rootDir, entry.fileName);
            const isDirectory = /\/$/.test(entry.fileName);
            const entryKey = path.relative(rootDir, entryPath).normalize("NFC");
            if (entryPaths.has(entryKey)) {
              throw new Error(
                `ZIP archive contains a duplicate normalized path: ${entry.fileName}`,
              );
            }
            entryPaths.add(entryKey);

            if (isDirectory) {
              await ensureSafeDirectory(rootDir, entryPath);
              debug("Created directory: %s", entry.fileName);
            } else {
              const bytesWritten = await extractFileEntry(
                zipfile,
                entry,
                entryPath,
                rootDir,
                limits,
                extractedSize,
              );
              extractedSize += bytesWritten;
              extractedFiles += 1;
              debug(
                "Extracted file: %s (%d bytes)",
                entry.fileName,
                bytesWritten,
              );
            }

            if (!settled) {
              zipfile.readEntry();
            }
          })().catch(fail);
        });

        zipfile.readEntry();
      },
    );
  });
}

async function readExactly(handle, buffer, offset, length, position) {
  let totalRead = 0;

  while (totalRead < length) {
    const { bytesRead } = await handle.read(
      buffer,
      offset + totalRead,
      length - totalRead,
      position + totalRead,
    );

    if (bytesRead === 0) {
      throw new Error("Invalid CRX file: truncated header");
    }

    totalRead += bytesRead;
  }
}

async function writeAll(handle, buffer, length) {
  let totalWritten = 0;

  while (totalWritten < length) {
    const { bytesWritten } = await handle.write(
      buffer,
      totalWritten,
      length - totalWritten,
    );

    if (bytesWritten === 0) {
      throw new Error("Failed to write temporary ZIP data");
    }

    totalWritten += bytesWritten;
  }
}

async function extractCrx(archivePath, destinationDir, options = {}) {
  debug("Extracting CRX archive: %s -> %s", archivePath, destinationDir);
  const limits = getArchiveLimits(options);

  // CRX files are ZIP files with a header. Copy the ZIP payload into a unique
  // temporary directory; using `${archivePath}.zip` can overwrite user data and
  // makes concurrent conversions race with one another.
  const handle = await fs.open(archivePath, "r");
  let temporaryDirectory;

  try {
    const headerBuffer = Buffer.alloc(16);
    await readExactly(handle, headerBuffer, 0, 12, 0);

    if (headerBuffer.toString("ascii", 0, 4) !== "Cr24") {
      throw new Error("Invalid CRX file: missing Cr24 signature");
    }

    const version = headerBuffer.readUInt32LE(4);
    debug("CRX version: %d", version);

    let zipOffset;

    if (version === 2) {
      await readExactly(handle, headerBuffer, 12, 4, 12);
      const publicKeyLength = headerBuffer.readUInt32LE(8);
      const signatureLength = headerBuffer.readUInt32LE(12);
      if (publicKeyLength + signatureLength > limits.maxCrxHeaderSize) {
        throw new Error("Invalid CRX file: header exceeds the safe limit");
      }
      zipOffset = 16 + publicKeyLength + signatureLength;
    } else if (version === 3) {
      const headerLength = headerBuffer.readUInt32LE(8);
      if (headerLength > limits.maxCrxHeaderSize) {
        throw new Error("Invalid CRX file: header exceeds the safe limit");
      }
      zipOffset = 12 + headerLength;
    } else {
      throw new Error(`Unsupported CRX version: ${version}`);
    }

    const stats = await handle.stat();
    if (stats.size > limits.maxArchiveSize) {
      throw new Error(
        `Invalid CRX file: package exceeds the ${limits.maxArchiveSize}-byte input limit`,
      );
    }
    if (!Number.isSafeInteger(zipOffset) || zipOffset >= stats.size) {
      throw new Error("Invalid CRX file: ZIP payload offset is out of range");
    }

    const zipSize = stats.size - zipOffset;
    debug("ZIP data starts at offset: %d", zipOffset);

    temporaryDirectory = await fs.mkdtemp(
      path.join(os.tmpdir(), "to-userscript-crx-"),
    );
    const temporaryZipPath = path.join(temporaryDirectory, "payload.zip");
    const temporaryZipHandle = await fs.open(temporaryZipPath, "wx");

    try {
      const buffer = Buffer.alloc(64 * 1024);
      let position = zipOffset;
      let remaining = zipSize;

      while (remaining > 0) {
        const chunkSize = Math.min(buffer.length, remaining);
        const { bytesRead } = await handle.read(buffer, 0, chunkSize, position);

        if (bytesRead === 0) {
          throw new Error("Invalid CRX file: truncated ZIP payload");
        }

        await writeAll(temporaryZipHandle, buffer, bytesRead);
        position += bytesRead;
        remaining -= bytesRead;
      }
    } finally {
      await temporaryZipHandle.close();
    }

    await extractZip(temporaryZipPath, destinationDir, options);
    return destinationDir;
  } finally {
    try {
      await handle.close();
    } finally {
      if (temporaryDirectory) {
        await fs
          .rm(temporaryDirectory, { recursive: true, force: true })
          .catch((error) => {
            debug("Failed to remove temporary CRX data: %s", error.message);
          });
      }
    }
  }
}

async function locateExtractedExtensionRoot(destinationDir) {
  const manifests = [];
  const pending = [destinationDir];

  while (pending.length > 0) {
    const currentDir = pending.pop();
    const entries = await fs.readdir(currentDir, { withFileTypes: true });
    for (const entry of entries) {
      const entryPath = path.join(currentDir, entry.name);
      if (entry.isDirectory()) {
        pending.push(entryPath);
      } else if (entry.isFile() && entry.name === "manifest.json") {
        manifests.push(entryPath);
      }
    }
  }

  const rootManifest = path.join(destinationDir, "manifest.json");
  if (manifests.includes(rootManifest)) return destinationDir;
  if (manifests.length === 1) return path.dirname(manifests[0]);
  if (manifests.length === 0) {
    throw new Error(
      "No manifest.json found after extraction. This may not be a valid browser extension.",
    );
  }
  throw new Error(
    `More than one nested extension manifest was found: ${manifests
      .map((manifestPath) => path.relative(destinationDir, manifestPath))
      .sort()
      .join(", ")}`,
  );
}

async function unpack(archivePath, destinationDir, options = {}) {
  debug("Starting unpack: %s -> %s", archivePath, destinationDir);

  try {
    // Ensure destination directory exists
    await fs.mkdir(destinationDir, { recursive: true });

    // Detect archive type
    const archiveType = await detectArchiveType(archivePath);
    debug("Archive type detected: %s", archiveType);

    // Extract based on type
    let result;
    if (archiveType === "crx") {
      result = await extractCrx(archivePath, destinationDir, options);
    } else {
      result = await extractZip(archivePath, destinationDir, options);
    }

    // Store/source ZIPs sometimes wrap the extension in one top-level folder.
    // Accept exactly one nested manifest while rejecting ambiguous archives.
    result = await locateExtractedExtensionRoot(destinationDir);
    debug("Manifest verified at: %s", path.join(result, "manifest.json"));

    debug("Unpack completed successfully: %s", result);
    return result;
  } catch (error) {
    const errorMsg = `Failed to unpack archive ${archivePath}: ${error.message}`;
    debug("Unpack error: %s", errorMsg);
    throw new Error(errorMsg);
  }
}

module.exports = {
  DEFAULT_ARCHIVE_LIMITS,
  unpack,
  detectArchiveType,
  extractZip,
  extractCrx,
  locateExtractedExtensionRoot,
  resolveArchiveEntryPath,
};
