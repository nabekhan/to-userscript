const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const {
  downloadFile,
  DEFAULT_MAX_DOWNLOAD_BYTES,
} = require("../../src/cli/download");

const temporaryRoots = [];

async function makeTemporaryRoot() {
  const root = await fs.mkdtemp(
    path.join(os.tmpdir(), "to-userscript-download-"),
  );
  temporaryRoots.push(root);
  return root;
}

afterEach(async () => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  await Promise.all(
    temporaryRoots
      .splice(0)
      .map((root) => fs.rm(root, { recursive: true, force: true })),
  );
});

describe("downloadFile", () => {
  it("publishes a successful download atomically", async () => {
    const root = await makeTemporaryRoot();
    const destination = path.join(root, "extension.zip");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("archive-bytes", { status: 200 })),
    );
    vi.spyOn(console, "log").mockImplementation(() => {});

    await expect(
      downloadFile("https://example.test/extension.zip", destination),
    ).resolves.toBe(destination);
    await expect(fs.readFile(destination, "utf8")).resolves.toBe(
      "archive-bytes",
    );
    await expect(fs.readdir(root)).resolves.toEqual(["extension.zip"]);
  });

  it("rejects an oversized declared response before opening output", async () => {
    const root = await makeTemporaryRoot();
    const destination = path.join(root, "extension.zip");
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response("12345", {
            status: 200,
            headers: { "content-length": "5" },
          }),
      ),
    );

    await expect(
      downloadFile("https://example.test/extension.zip", destination, {
        maxBytes: 4,
      }),
    ).rejects.toThrow(/4-byte limit/);
    await expect(fs.readdir(root)).resolves.toEqual([]);
  });

  it("removes a partial temporary download and preserves existing output", async () => {
    const root = await makeTemporaryRoot();
    const destination = path.join(root, "extension.zip");
    await fs.writeFile(destination, "existing");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("12345", { status: 200 })),
    );
    vi.spyOn(console, "log").mockImplementation(() => {});

    await expect(
      downloadFile("https://example.test/extension.zip", destination, {
        maxBytes: 4,
      }),
    ).rejects.toThrow(/while streaming/);
    await expect(fs.readFile(destination, "utf8")).resolves.toBe("existing");
    await expect(fs.readdir(root)).resolves.toEqual(["extension.zip"]);
  });

  it("does not clobber a completed existing download by default", async () => {
    const root = await makeTemporaryRoot();
    const destination = path.join(root, "extension.zip");
    await fs.writeFile(destination, "existing");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("replacement", { status: 200 })),
    );
    vi.spyOn(console, "log").mockImplementation(() => {});

    await expect(
      downloadFile("https://example.test/extension.zip", destination),
    ).rejects.toMatchObject({ code: "EEXIST", path: destination });

    await expect(fs.readFile(destination, "utf8")).resolves.toBe("existing");
    await expect(fs.readdir(root)).resolves.toEqual(["extension.zip"]);
  });

  it("atomically replaces a completed download when forced", async () => {
    const root = await makeTemporaryRoot();
    const destination = path.join(root, "extension.zip");
    await fs.writeFile(destination, "existing");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("replacement", { status: 200 })),
    );
    vi.spyOn(console, "log").mockImplementation(() => {});

    await expect(
      downloadFile("https://example.test/extension.zip", destination, {
        force: true,
      }),
    ).resolves.toBe(destination);

    await expect(fs.readFile(destination, "utf8")).resolves.toBe("replacement");
    await expect(fs.readdir(root)).resolves.toEqual(["extension.zip"]);
  });

  it("lets exactly one concurrent no-clobber download publish", async () => {
    const root = await makeTemporaryRoot();
    const destination = path.join(root, "extension.zip");
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url) => new Response(String(url), { status: 200 })),
    );
    vi.spyOn(console, "log").mockImplementation(() => {});

    const results = await Promise.allSettled([
      downloadFile("https://example.test/first.zip", destination),
      downloadFile("https://example.test/second.zip", destination),
    ]);

    expect(results.filter(({ status }) => status === "fulfilled")).toHaveLength(
      1,
    );
    expect(results.filter(({ status }) => status === "rejected")).toHaveLength(
      1,
    );
    await expect(fs.readFile(destination, "utf8")).resolves.toMatch(
      /^https:\/\/example\.test\/(first|second)\.zip$/,
    );
    await expect(fs.readdir(root)).resolves.toEqual(["extension.zip"]);
  });

  it("exposes a bounded default", () => {
    expect(DEFAULT_MAX_DOWNLOAD_BYTES).toBe(512 * 1024 * 1024);
  });
});
