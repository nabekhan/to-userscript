const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { beautifyScript, minifyScript } = require("../../src/cli/minify");

const temporaryRoots = [];

async function makeScript(content) {
  const root = await fs.mkdtemp(
    path.join(os.tmpdir(), "to-userscript-format-"),
  );
  temporaryRoots.push(root);
  const scriptPath = path.join(root, "fixture.user.js");
  await fs.writeFile(scriptPath, content);
  return scriptPath;
}

afterEach(async () => {
  await Promise.all(
    temporaryRoots
      .splice(0)
      .map((root) => fs.rm(root, { recursive: true, force: true })),
  );
});

describe("userscript formatting", () => {
  const metadata = [
    "// ==UserScript==",
    "// @name        Format fixture",
    "// @match       https://example.test/*",
    "// ==/UserScript==",
  ].join("\n");

  it("preserves metadata while minifying valid JavaScript", async () => {
    const scriptPath = await makeScript(
      `${metadata}\n\n(function () { const value = 1 + 2; console.log(value); })();\n`,
    );

    await minifyScript(scriptPath);
    const result = await fs.readFile(scriptPath, "utf8");
    expect(result.startsWith(metadata)).toBe(true);
    expect(result).toContain("console.log(3)");
  });

  it("reports minifier syntax errors and preserves the original file", async () => {
    const original = `${metadata}\n\n(function () { const = broken; })();\n`;
    const scriptPath = await makeScript(original);

    await expect(minifyScript(scriptPath)).rejects.toThrow(
      /Failed to minify script/,
    );
    await expect(fs.readFile(scriptPath, "utf8")).resolves.toBe(original);
  });

  it("reports beautifier syntax errors and preserves the original file", async () => {
    const original = `${metadata}\n\n(function () { const = broken; })();\n`;
    const scriptPath = await makeScript(original);

    await expect(beautifyScript(scriptPath)).rejects.toThrow(
      /Failed to beautify script/,
    );
    await expect(fs.readFile(scriptPath, "utf8")).resolves.toBe(original);
  });
});
