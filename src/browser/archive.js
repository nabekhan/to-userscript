import { unzipSync } from "fflate";

export const BROWSER_ARCHIVE_LIMITS = Object.freeze({
  maxArchiveBytes: 256 * 1024 * 1024,
  maxEntries: 10_000,
  maxEntryBytes: 128 * 1024 * 1024,
  maxExpandedBytes: 512 * 1024 * 1024,
  maxCrxHeaderBytes: 16 * 1024 * 1024,
  maxPathLength: 4_096,
  maxCompressionRatio: 1_000,
});

function asBytes(value) {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) {
    return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  }
  throw new TypeError("Archive data must be an ArrayBuffer or Uint8Array");
}

function readUint32(bytes, offset) {
  if (offset < 0 || offset + 4 > bytes.byteLength) {
    throw new Error("The CRX header is truncated");
  }
  return new DataView(
    bytes.buffer,
    bytes.byteOffset,
    bytes.byteLength,
  ).getUint32(offset, true);
}

function hasPrefix(bytes, prefix) {
  return prefix.every((byte, index) => bytes[index] === byte);
}

function isZip(bytes) {
  return (
    hasPrefix(bytes, [0x50, 0x4b, 0x03, 0x04]) ||
    hasPrefix(bytes, [0x50, 0x4b, 0x05, 0x06]) ||
    hasPrefix(bytes, [0x50, 0x4b, 0x07, 0x08])
  );
}

/**
 * Returns the ZIP payload from a ZIP, CRX2, or CRX3 container.
 * CRX signatures are intentionally not treated as verified: conversion only
 * needs the packaged ZIP and is not an extension-install verification flow.
 */
export function extractZipPayload(input, limits = BROWSER_ARCHIVE_LIMITS) {
  const bytes = asBytes(input);
  if (bytes.byteLength > limits.maxArchiveBytes) {
    throw new Error(
      `Archive is too large (${bytes.byteLength} bytes; limit ${limits.maxArchiveBytes})`,
    );
  }

  if (isZip(bytes)) {
    return { bytes, container: "zip", warnings: [] };
  }

  if (!hasPrefix(bytes, [0x43, 0x72, 0x32, 0x34])) {
    throw new Error("This file is neither a ZIP archive nor a CRX package");
  }

  const version = readUint32(bytes, 4);
  let zipOffset;

  if (version === 2) {
    const publicKeyLength = readUint32(bytes, 8);
    const signatureLength = readUint32(bytes, 12);
    const headerLength = publicKeyLength + signatureLength;
    if (
      !Number.isSafeInteger(headerLength) ||
      headerLength > limits.maxCrxHeaderBytes
    ) {
      throw new Error("The CRX2 header exceeds the safe browser limit");
    }
    zipOffset = 16 + headerLength;
  } else if (version === 3) {
    const headerLength = readUint32(bytes, 8);
    if (headerLength > limits.maxCrxHeaderBytes) {
      throw new Error("The CRX3 header exceeds the safe browser limit");
    }
    zipOffset = 12 + headerLength;
  } else {
    throw new Error(`Unsupported CRX format version: ${version}`);
  }

  if (zipOffset >= bytes.byteLength) {
    throw new Error("The CRX package does not contain a ZIP payload");
  }
  const payload = bytes.subarray(zipOffset);
  if (!isZip(payload)) {
    throw new Error("The CRX ZIP payload is missing or malformed");
  }

  return {
    bytes: payload,
    container: `crx${version}`,
    warnings: [
      "The CRX container was unpacked locally; its publisher signature was not verified.",
    ],
  };
}

export function normalizeBrowserPath(rawPath, limits = BROWSER_ARCHIVE_LIMITS) {
  if (typeof rawPath !== "string" || rawPath.length === 0) {
    throw new Error("Archive entry has an empty path");
  }
  if (rawPath.length > limits.maxPathLength) {
    throw new Error(
      `Archive entry path is longer than ${limits.maxPathLength} characters`,
    );
  }
  if (/[\x00-\x1f\x7f]/.test(rawPath)) {
    throw new Error("Archive entry path contains control characters");
  }
  if (rawPath.includes("\\")) {
    throw new Error(
      `Archive entry uses an ambiguous backslash path: ${rawPath}`,
    );
  }
  if (rawPath.startsWith("/") || /^[A-Za-z]:/.test(rawPath)) {
    throw new Error(`Archive entry uses an absolute path: ${rawPath}`);
  }

  const segments = rawPath.split("/");
  const normalized = [];
  for (const segment of segments) {
    if (!segment || segment === ".") continue;
    if (segment === "..") {
      throw new Error(`Archive entry escapes the extension root: ${rawPath}`);
    }
    normalized.push(segment.normalize("NFC"));
  }

  if (normalized.length === 0) {
    throw new Error(`Archive entry does not name a file: ${rawPath}`);
  }
  return normalized.join("/");
}

function locateExtensionRoot(paths) {
  const manifestPaths = paths.filter(
    (filePath) =>
      filePath === "manifest.json" || filePath.endsWith("/manifest.json"),
  );
  if (manifestPaths.length === 0) {
    throw new Error("No manifest.json was found in the selected extension");
  }

  const rootManifest = manifestPaths.find(
    (filePath) => filePath === "manifest.json",
  );
  if (rootManifest) return "";
  if (manifestPaths.length !== 1) {
    throw new Error(
      `More than one extension manifest was found (${manifestPaths.join(", ")})`,
    );
  }
  return manifestPaths[0].slice(0, -"manifest.json".length);
}

export function createExtensionFileMap(
  entries,
  limits = BROWSER_ARCHIVE_LIMITS,
) {
  if (!Array.isArray(entries)) {
    throw new TypeError("Extension entries must be an array");
  }
  if (entries.length > limits.maxEntries) {
    throw new Error(
      `Extension has too many entries (${entries.length}; limit ${limits.maxEntries})`,
    );
  }

  const normalizedEntries = [];
  const seen = new Set();
  let expandedBytes = 0;

  for (const entry of entries) {
    if (!entry || typeof entry.name !== "string") {
      throw new Error("Extension entry is missing a file name");
    }
    if (entry.name.endsWith("/")) continue;
    const name = normalizeBrowserPath(entry.name, limits);
    const data = asBytes(entry.data);
    if (data.byteLength > limits.maxEntryBytes) {
      throw new Error(`Extension entry is too large: ${name}`);
    }
    expandedBytes += data.byteLength;
    if (expandedBytes > limits.maxExpandedBytes) {
      throw new Error(
        "Expanded extension exceeds the safe browser memory limit",
      );
    }
    if (seen.has(name)) {
      throw new Error(
        `Extension contains a duplicate normalized path: ${name}`,
      );
    }
    seen.add(name);
    normalizedEntries.push({ name, data });
  }

  const root = locateExtensionRoot(
    normalizedEntries.map((entry) => entry.name),
  );
  const files = new Map();
  for (const entry of normalizedEntries) {
    if (!entry.name.startsWith(root)) continue;
    const relativePath = entry.name.slice(root.length);
    if (!relativePath || relativePath.startsWith("../")) continue;
    files.set(relativePath, entry.data);
  }

  return {
    files,
    root: root.replace(/\/$/, ""),
    entryCount: files.size,
    expandedBytes: [...files.values()].reduce(
      (total, data) => total + data.byteLength,
      0,
    ),
  };
}

export function unpackExtensionArchive(input, limits = BROWSER_ARCHIVE_LIMITS) {
  const payload = extractZipPayload(input, limits);
  const entries = [];
  const seen = new Set();
  let entryCount = 0;
  let expandedBytes = 0;

  let unzipped;
  try {
    unzipped = unzipSync(payload.bytes, {
      filter(file) {
        entryCount += 1;
        if (entryCount > limits.maxEntries) {
          throw new Error(`Archive has more than ${limits.maxEntries} entries`);
        }
        const normalized = normalizeBrowserPath(file.name, limits);
        if (!file.name.endsWith("/") && seen.has(normalized)) {
          throw new Error(
            `Archive contains a duplicate normalized path: ${normalized}`,
          );
        }
        seen.add(normalized);
        if (file.originalSize > limits.maxEntryBytes) {
          throw new Error(`Archive entry is too large: ${normalized}`);
        }
        expandedBytes += file.originalSize;
        if (expandedBytes > limits.maxExpandedBytes) {
          throw new Error(
            "Archive expands beyond the safe browser memory limit",
          );
        }
        if (
          file.originalSize > 1024 * 1024 &&
          file.size > 0 &&
          file.originalSize / file.size > limits.maxCompressionRatio
        ) {
          throw new Error(
            `Archive entry has an unsafe compression ratio: ${normalized}`,
          );
        }
        return !file.name.endsWith("/");
      },
    });
  } catch (error) {
    throw new Error(`Could not unpack the extension archive: ${error.message}`);
  }

  for (const [name, data] of Object.entries(unzipped)) {
    entries.push({ name, data });
  }
  const extension = createExtensionFileMap(entries, limits);
  return {
    ...extension,
    container: payload.container,
    warnings: payload.warnings,
  };
}
