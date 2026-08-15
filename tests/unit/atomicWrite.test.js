const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { writeFileAtomic } = require("../../src/atomicWrite");

const temporaryRoots = [];

afterEach(async () => {
  await Promise.all(
    temporaryRoots
      .splice(0)
      .map((root) => fs.rm(root, { recursive: true, force: true })),
  );
});

describe("writeFileAtomic", () => {
  async function makeOutputPath() {
    const root = await fs.mkdtemp(
      path.join(os.tmpdir(), "to-userscript-atomic-"),
    );
    temporaryRoots.push(root);
    return path.join(root, "nested", "artifact.user.js");
  }

  it("creates parent directories and publishes a complete file", async () => {
    const output = await makeOutputPath();

    await writeFileAtomic(output, "first", "utf8");

    await expect(fs.readFile(output, "utf8")).resolves.toBe("first");
    await expect(fs.readdir(path.dirname(output))).resolves.toEqual([
      "artifact.user.js",
    ]);
  });

  it("does not clobber an existing destination by default", async () => {
    const output = await makeOutputPath();
    await writeFileAtomic(output, "first", "utf8");

    await expect(
      writeFileAtomic(output, "second", "utf8"),
    ).rejects.toMatchObject({ code: "EEXIST", path: output });

    await expect(fs.readFile(output, "utf8")).resolves.toBe("first");
    await expect(fs.readdir(path.dirname(output))).resolves.toEqual([
      "artifact.user.js",
    ]);
  });

  it("lets exactly one concurrent no-clobber writer publish", async () => {
    const output = await makeOutputPath();

    const results = await Promise.allSettled([
      writeFileAtomic(output, "first", "utf8"),
      writeFileAtomic(output, "second", "utf8"),
    ]);

    expect(results.filter(({ status }) => status === "fulfilled")).toHaveLength(
      1,
    );
    expect(results.filter(({ status }) => status === "rejected")).toHaveLength(
      1,
    );
    await expect(fs.readFile(output, "utf8")).resolves.toMatch(
      /^(first|second)$/,
    );
    await expect(fs.readdir(path.dirname(output))).resolves.toEqual([
      "artifact.user.js",
    ]);
  });

  it("atomically replaces the destination only when forced", async () => {
    const output = await makeOutputPath();
    await writeFileAtomic(output, "first", "utf8");

    await writeFileAtomic(output, "second", {
      encoding: "utf8",
      force: true,
    });

    await expect(fs.readFile(output, "utf8")).resolves.toBe("second");
    await expect(fs.readdir(path.dirname(output))).resolves.toEqual([
      "artifact.user.js",
    ]);
  });
});
