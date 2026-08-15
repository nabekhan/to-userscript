const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const {
  generateOutputPath,
  run,
  runDownload,
  safeFilenameComponent,
} = require("../../src/cli/workflow");
const download = require("../../src/cli/download");

describe("CLI output path generation", () => {
  it("sanitizes untrusted manifest versions as one filename component", async () => {
    const output = await generateOutputPath(
      { target: "userscript" },
      { name: "Fixture", version: "../../outside/evil" },
    );

    expect(path.dirname(output)).toBe(process.cwd());
    expect(path.basename(output)).toBe("fixture-outside-evil.user.js");
  });

  it("uses nonempty bounded components", () => {
    expect(safeFilenameComponent("../../", "fallback")).toBe("fallback");
    expect(safeFilenameComponent(" release 1 / beta ", "fallback")).toBe(
      "release-1-beta",
    );
    expect(safeFilenameComponent("x".repeat(200), "fallback")).toHaveLength(96);
  });

  it("rejects an unpacked manifest symlink that escapes the source directory", async () => {
    const parent = await fs.mkdtemp(
      path.join(os.tmpdir(), "to-userscript-workflow-manifest-"),
    );
    const extensionRoot = path.join(parent, "extension");
    const outsideManifest = path.join(parent, "outside.json");

    try {
      await fs.mkdir(extensionRoot);
      await fs.writeFile(
        outsideManifest,
        JSON.stringify({ name: "Outside", version: "1.0.0" }),
        "utf8",
      );
      await fs.symlink(
        outsideManifest,
        path.join(extensionRoot, "manifest.json"),
      );

      await expect(
        run({
          source: extensionRoot,
          output: path.join(parent, "output.user.js"),
          target: "userscript",
          force: false,
        }),
      ).rejects.toThrow(/symbolic link/);
    } finally {
      await fs.rm(parent, { recursive: true, force: true });
    }
  });

  it("threads force through conversion output and report publication", async () => {
    const parent = await fs.mkdtemp(
      path.join(os.tmpdir(), "to-userscript-workflow-force-"),
    );
    const outputFile = path.join(parent, "output.user.js");
    const reportFile = path.join(parent, "compatibility.json");

    try {
      await fs.writeFile(outputFile, "old output", "utf8");
      await fs.writeFile(reportFile, "old report", "utf8");

      await run({
        source: path.resolve(__dirname, "../fixtures/basic-extension"),
        output: outputFile,
        target: "userscript",
        compatibilityReport: reportFile,
        force: true,
      });

      await expect(fs.readFile(outputFile, "utf8")).resolves.toContain(
        "// ==UserScript==",
      );
      await expect(fs.readFile(reportFile, "utf8")).resolves.toMatch(
        /^\{\n  "target": "quoid",/,
      );
    } finally {
      await fs.rm(parent, { recursive: true, force: true });
    }
  });

  it("threads force through explicit download publication", async () => {
    const parent = await fs.mkdtemp(
      path.join(os.tmpdir(), "to-userscript-workflow-download-force-"),
    );
    const outputFile = path.join(parent, "extension.zip");
    const resolvedUrl = "https://cdn.example.test/extension.zip";
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const resolveDownload = vi
      .spyOn(download, "getDownloadableUrl")
      .mockResolvedValue(resolvedUrl);
    const publishDownload = vi
      .spyOn(download, "downloadFile")
      .mockResolvedValue(outputFile);

    try {
      await fs.writeFile(outputFile, "old archive", "utf8");

      await runDownload({
        source: "https://example.test/extension.zip",
        output: outputFile,
        force: true,
      });

      expect(resolveDownload).toHaveBeenCalledTimes(1);
      expect(publishDownload).toHaveBeenCalledWith(resolvedUrl, outputFile, {
        force: true,
      });
    } finally {
      log.mockRestore();
      resolveDownload.mockRestore();
      publishDownload.mockRestore();
      await fs.rm(parent, { recursive: true, force: true });
    }
  });
});
