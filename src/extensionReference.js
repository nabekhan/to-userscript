const UNSAFE_EXTENSION_PATH = "ERR_UNSAFE_EXTENSION_PATH";

const URI_SCHEME = /^[a-z][a-z\d+.-]*:/i;
const CONTROL_CHARACTER = /[\x00-\x1f\x7f]/;

function extensionReferenceError(message) {
  const error = new Error(message);
  error.code = UNSAFE_EXTENSION_PATH;
  return error;
}

function validateReferenceText(reference) {
  if (typeof reference !== "string" || reference.length === 0) {
    throw extensionReferenceError("Extension path must be a non-empty string");
  }
  if (CONTROL_CHARACTER.test(reference)) {
    throw extensionReferenceError(
      "Extension path contains a control character",
    );
  }
  if (reference.includes("\\")) {
    throw extensionReferenceError(
      `Extension path uses an ambiguous backslash separator: ${reference}`,
    );
  }
  if (URI_SCHEME.test(reference)) {
    throw extensionReferenceError(
      `URL or host-absolute extension path is not allowed: ${reference}`,
    );
  }
  if (reference.startsWith("//")) {
    throw extensionReferenceError(
      `Protocol-relative, UNC, or multiply rooted extension path is not allowed: ${reference}`,
    );
  }
}

function decodeReferencePath(reference) {
  try {
    return decodeURIComponent(reference);
  } catch {
    throw extensionReferenceError(
      `Extension path has invalid percent encoding: ${reference}`,
    );
  }
}

/**
 * Resolves a packaged-resource reference into a canonical extension-root path.
 *
 * WebExtension resource references use URL-path semantics. A single leading
 * slash means "from the extension root"; it is never passed to the host file
 * system. Relative references are first joined to their declaring file's
 * directory, and only then normalized, so `../assets/file` remains valid when
 * the final path is still inside the extension.
 *
 * @param {string} reference Packaged-resource reference.
 * @param {object} [options]
 * @param {string} [options.baseDirectory] Canonical extension-relative base.
 * @param {boolean} [options.allowRootRelative] Allow exactly one leading `/`.
 * @param {boolean} [options.decode] Decode URL percent escapes before resolving.
 * @param {boolean} [options.stripQueryAndFragment] Ignore URL query/fragment.
 * @returns {string} Canonical extension-root-relative path.
 */
function resolveExtensionReferencePath(
  reference,
  {
    baseDirectory = "",
    allowRootRelative = false,
    decode = false,
    stripQueryAndFragment = false,
  } = {},
) {
  validateReferenceText(reference);

  let pathReference = stripQueryAndFragment
    ? reference.split(/[?#]/, 1)[0]
    : reference;
  if (decode) pathReference = decodeReferencePath(pathReference);
  validateReferenceText(pathReference);

  const rootRelative = pathReference.startsWith("/");
  if (rootRelative && !allowRootRelative) {
    throw extensionReferenceError(
      `Host-absolute extension path is not allowed here: ${reference}`,
    );
  }

  // Strip exactly the one WebExtension extension-root marker. `//` was
  // rejected above rather than silently collapsed into the same path.
  if (rootRelative) pathReference = pathReference.slice(1);
  if (pathReference.includes("//") || pathReference.endsWith("/")) {
    throw extensionReferenceError(
      `Extension path uses ambiguous slash separators: ${reference}`,
    );
  }

  const resolvedSegments = [];
  if (!rootRelative && baseDirectory) {
    validateReferenceText(baseDirectory);
    if (baseDirectory.startsWith("/")) {
      throw extensionReferenceError(
        `Extension base directory must be root-relative: ${baseDirectory}`,
      );
    }
    for (const segment of baseDirectory.split("/")) {
      if (!segment || segment === ".") continue;
      if (segment === "..") {
        throw extensionReferenceError(
          `Extension base directory resolves outside the extension: ${baseDirectory}`,
        );
      }
      resolvedSegments.push(segment);
    }
  }

  for (const segment of pathReference.split("/")) {
    if (!segment || segment === ".") continue;
    if (segment === "..") {
      if (resolvedSegments.length === 0) {
        throw extensionReferenceError(
          `Extension path resolves outside the extension directory: ${reference}`,
        );
      }
      resolvedSegments.pop();
      continue;
    }
    resolvedSegments.push(segment);
  }

  const normalized = resolvedSegments.join("/");
  if (!normalized) {
    throw extensionReferenceError(
      `Extension path does not identify a packaged file: ${reference}`,
    );
  }
  return normalized;
}

function normalizeExtensionReference(reference, { rootRelative = false } = {}) {
  return resolveExtensionReferencePath(reference, {
    allowRootRelative: rootRelative,
  });
}

function normalizeManifestResourcePath(reference) {
  return resolveExtensionReferencePath(reference, {
    allowRootRelative: true,
    decode: true,
    stripQueryAndFragment: true,
  });
}

module.exports = {
  UNSAFE_EXTENSION_PATH,
  extensionReferenceError,
  normalizeExtensionReference,
  normalizeManifestResourcePath,
  resolveExtensionReferencePath,
};
