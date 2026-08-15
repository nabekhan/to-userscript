const childProcess = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const projectRoot = path.resolve(__dirname, "../..");
const cliPath = path.join(projectRoot, "src/cli/index.js");
const fixturePath = path.join(projectRoot, "tests/fixtures/basic-extension");

function runConvert(args = []) {
  const tempDirectory = fs.mkdtempSync(
    path.join(os.tmpdir(), "to-userscript-cli-test-"),
  );
  const outputPath = path.join(tempDirectory, "fixture.user.js");
  const result = childProcess.spawnSync(
    process.execPath,
    [cliPath, "convert", fixturePath, "--output", outputPath, ...args],
    {
      cwd: projectRoot,
      encoding: "utf8",
      env: { ...process.env, DEBUG: "" },
    },
  );

  fs.rmSync(tempDirectory, { recursive: true, force: true });
  return result;
}

describe("CLI verbose logging", () => {
  it.each([[["--verbose"]], [["-v"]]])(
    "enables to-userscript debug namespaces for %s",
    (args) => {
      const result = runConvert(args);

      expect(result.status).toBe(0);
      expect(result.stderr).toContain(
        "to-userscript:cli:workflow Starting conversion with config:",
      );
    },
  );

  it("does not emit debug logs by default", () => {
    const result = runConvert();

    expect(result.status).toBe(0);
    expect(result.stderr).not.toContain("to-userscript:cli:workflow");
  });
});
