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
  normalizeExtensionReference,
  resolveContainedFile,
  resolveContainedFileSync,
};
