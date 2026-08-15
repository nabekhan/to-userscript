import { createExtensionFileMap, unpackExtensionArchive } from "./archive.js";
import { convertBrowserExtension } from "./converter.js";

function postProgress(jobId, stage, detail) {
  self.postMessage({ type: "progress", jobId, stage, detail });
}

function serializeError(error) {
  return {
    name: error?.name || "Error",
    message: error?.message || String(error),
    stack: error?.stack || "",
  };
}

self.addEventListener("message", async (event) => {
  const { type, jobId, input } = event.data || {};
  if (type !== "convert") return;

  try {
    postProgress(jobId, "reading", "Reading the extension package");
    let extensionSource;
    if (input?.kind === "archive") {
      extensionSource = unpackExtensionArchive(input.bytes);
    } else if (input?.kind === "folder") {
      extensionSource = {
        ...createExtensionFileMap(input.entries || []),
        container: "folder",
        warnings: [],
      };
    } else {
      throw new Error(
        "Choose a ZIP, XPI, CRX, or extension folder to continue",
      );
    }

    postProgress(jobId, "analyzing", "Checking APIs and manifest features");
    const result = await convertBrowserExtension({
      files: extensionSource.files,
      source: extensionSource,
    });
    postProgress(jobId, "complete", "Conversion complete");
    self.postMessage({ type: "result", jobId, result });
  } catch (error) {
    self.postMessage({ type: "error", jobId, error: serializeError(error) });
  }
});
