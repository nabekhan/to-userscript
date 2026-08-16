const fs = require("fs");
const path = require("path");
const {
  UNSAFE_EXTENSION_PATH,
  extensionReferenceError: pathSafetyError,
  normalizeExtensionReference,
  resolveExtensionReferencePath,
} = require("./extensionReference");

function isContainedPath(rootPath, candidatePath) {
  const relative = path.relative(rootPath, candidatePath);
  return (
    relative === "" ||
    (relative !== ".." &&
      !relative.startsWith(`..${path.sep}`) &&
      !path.isAbsolute(relative))
  );
}

async function resolveContainedFile(
  extensionRoot,
  reference,
  { baseDir = extensionRoot, rootRelative = false } = {},
) {
  const absoluteRoot = path.resolve(extensionRoot);
  const absoluteBase = path.resolve(baseDir);
  if (!isContainedPath(absoluteRoot, absoluteBase)) {
    throw pathSafetyError("Asset base directory is outside the extension root");
  }

  const baseDirectory = path
    .relative(absoluteRoot, absoluteBase)
    .split(path.sep)
    .join("/");
  const normalized = resolveExtensionReferencePath(reference, {
    baseDirectory,
    allowRootRelative: rootRelative,
  });
  const candidate = path.resolve(absoluteRoot, normalized);
  if (!isContainedPath(absoluteRoot, candidate)) {
    throw pathSafetyError(
      `Extension path resolves outside the extension directory: ${reference}`,
    );
  }

  let realRoot;
  let realCandidate;
  try {
    [realRoot, realCandidate] = await Promise.all([
      fs.promises.realpath(absoluteRoot),
      fs.promises.realpath(candidate),
    ]);
  } catch (error) {
    if (error.code === "ENOENT") {
      const missing = new Error(`Extension file not found: ${reference}`);
      missing.code = "ENOENT";
      throw missing;
    }
    throw error;
  }

  if (!isContainedPath(realRoot, realCandidate)) {
    throw pathSafetyError(
      `Extension path escapes through a symbolic link: ${reference}`,
    );
  }

  const stats = await fs.promises.stat(realCandidate);
  if (!stats.isFile()) {
    throw new Error(`Extension path is not a file: ${reference}`);
  }
  return realCandidate;
}

/**
 * Distinguishes a genuinely absent, safely contained file from a missing path
 * reached through a broken or escaping symbolic link. Call this only after a
 * contained-file lookup reports ENOENT.
 *
 * @param {string} extensionRoot Absolute extension-package root
 * @param {string} reference Canonical or manifest resource reference
 * @returns {Promise<boolean>} True only when no lexical entry exists and the
 * nearest existing ancestor resolves inside the extension root
 */
async function isSafelyMissingContainedFile(extensionRoot, reference) {
  const absoluteRoot = path.resolve(extensionRoot);
  const normalized = resolveExtensionReferencePath(reference, {
    allowRootRelative: true,
  });
  const candidate = path.resolve(absoluteRoot, normalized);
  if (!isContainedPath(absoluteRoot, candidate)) {
    throw pathSafetyError(
      `Extension path resolves outside the extension directory: ${reference}`,
    );
  }

  try {
    await fs.promises.lstat(candidate);
    // A lexical entry that cannot be resolved is commonly a dangling symlink,
    // not an absent packaged file that is safe to omit.
    return false;
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }

  const realRoot = await fs.promises.realpath(absoluteRoot);
  let ancestor = path.dirname(candidate);
  while (isContainedPath(absoluteRoot, ancestor)) {
    try {
      await fs.promises.lstat(ancestor);
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      if (ancestor === absoluteRoot) throw error;
      ancestor = path.dirname(ancestor);
      continue;
    }

    // Keep realpath separate from lstat's ENOENT branch: a broken ancestor
    // symlink must remain fatal rather than looking like an absent directory.
    const realAncestor = await fs.promises.realpath(ancestor);
    if (!isContainedPath(realRoot, realAncestor)) {
      throw pathSafetyError(
        `Extension path escapes through a symbolic link: ${reference}`,
      );
    }
    return true;
  }

  throw pathSafetyError(
    `Extension path resolves outside the extension directory: ${reference}`,
  );
}

function resolveContainedFileSync(
  extensionRoot,
  reference,
  { baseDir = extensionRoot, rootRelative = false } = {},
) {
  const absoluteRoot = path.resolve(extensionRoot);
  const absoluteBase = path.resolve(baseDir);
  if (!isContainedPath(absoluteRoot, absoluteBase)) {
    throw pathSafetyError("Asset base directory is outside the extension root");
  }

  const baseDirectory = path
    .relative(absoluteRoot, absoluteBase)
    .split(path.sep)
    .join("/");
  const normalized = resolveExtensionReferencePath(reference, {
    baseDirectory,
    allowRootRelative: rootRelative,
  });
  const candidate = path.resolve(absoluteRoot, normalized);
  if (!isContainedPath(absoluteRoot, candidate)) {
    throw pathSafetyError(
      `Extension path resolves outside the extension directory: ${reference}`,
    );
  }

  const realRoot = fs.realpathSync(absoluteRoot);
  const realCandidate = fs.realpathSync(candidate);
  if (!isContainedPath(realRoot, realCandidate)) {
    throw pathSafetyError(
      `Extension path escapes through a symbolic link: ${reference}`,
    );
  }
  if (!fs.statSync(realCandidate).isFile()) {
    throw new Error(`Extension path is not a file: ${reference}`);
  }
  return realCandidate;
}

function isUnsafeExtensionPathError(error) {
  return Boolean(error && error.code === UNSAFE_EXTENSION_PATH);
}

module.exports = {
  UNSAFE_EXTENSION_PATH,
  isContainedPath,
  isUnsafeExtensionPathError,
  isSafelyMissingContainedFile,
  normalizeExtensionReference,
  resolveContainedFile,
  resolveContainedFileSync,
};
