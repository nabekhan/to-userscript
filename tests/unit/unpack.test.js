const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { deflateRawSync } = require("node:zlib");
const {
  extractCrx,
  extractZip,
  locateExtractedExtensionRoot,
  resolveArchiveEntryPath,
} = require("../../src/cli/unpack");

const temporaryRoots = [];

async function makeTemporaryRoot() {
  const root = await fs.mkdtemp(
    path.join(os.tmpdir(), "to-userscript-unpack-"),
  );
  temporaryRoots.push(root);
  return root;
}

function crc32(buffer) {
  let crc = 0xffffffff;

  for (const byte of buffer) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
  }

  return (crc ^ 0xffffffff) >>> 0;
}

function createZip(entries) {
  const localRecords = [];
  const centralRecords = [];
  let localOffset = 0;

  for (const fixtureEntry of entries) {
    const name = Buffer.from(fixtureEntry.name, "utf8");
    const data = Buffer.isBuffer(fixtureEntry.data)
      ? fixtureEntry.data
      : Buffer.from(fixtureEntry.data ?? "", "utf8");
    const compressionMethod = fixtureEntry.compress ? 8 : 0;
    const compressedData = fixtureEntry.compress ? deflateRawSync(data) : data;
    const checksum = crc32(data);

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0x0800, 6);
    localHeader.writeUInt16LE(compressionMethod, 8);
    localHeader.writeUInt32LE(checksum, 14);
    localHeader.writeUInt32LE(compressedData.length, 18);
    localHeader.writeUInt32LE(data.length, 22);
    localHeader.writeUInt16LE(name.length, 26);

    const localRecord = Buffer.concat([localHeader, name, compressedData]);
    localRecords.push(localRecord);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0x0800, 8);
    centralHeader.writeUInt16LE(compressionMethod, 10);
    centralHeader.writeUInt32LE(checksum, 16);
    centralHeader.writeUInt32LE(compressedData.length, 20);
    centralHeader.writeUInt32LE(data.length, 24);
    centralHeader.writeUInt16LE(name.length, 28);
    centralHeader.writeUInt32LE(localOffset, 42);
    centralRecords.push(Buffer.concat([centralHeader, name]));

    localOffset += localRecord.length;
  }

  const centralDirectory = Buffer.concat(centralRecords);
  const endRecord = Buffer.alloc(22);
  endRecord.writeUInt32LE(0x06054b50, 0);
  endRecord.writeUInt16LE(entries.length, 8);
  endRecord.writeUInt16LE(entries.length, 10);
  endRecord.writeUInt32LE(centralDirectory.length, 12);
  endRecord.writeUInt32LE(localOffset, 16);

  return Buffer.concat([...localRecords, centralDirectory, endRecord]);
}

function createZip64WithCompressedSize(compressedSize) {
  const name = Buffer.from("large.bin", "utf8");
  const localHeader = Buffer.alloc(30);
  localHeader.writeUInt32LE(0x04034b50, 0);
  localHeader.writeUInt16LE(20, 4);
  localHeader.writeUInt16LE(0x0800, 6);
  localHeader.writeUInt16LE(8, 8);
  localHeader.writeUInt16LE(name.length, 26);
  const localRecord = Buffer.concat([localHeader, name]);

  const zip64Data = Buffer.alloc(16);
  zip64Data.writeBigUInt64LE(BigInt(1024 * 1024 + 1), 0);
  zip64Data.writeBigUInt64LE(compressedSize, 8);
  const zip64Extra = Buffer.alloc(4);
  zip64Extra.writeUInt16LE(0x0001, 0);
  zip64Extra.writeUInt16LE(zip64Data.length, 2);

  const centralHeader = Buffer.alloc(46);
  centralHeader.writeUInt32LE(0x02014b50, 0);
  centralHeader.writeUInt16LE(45, 4);
  centralHeader.writeUInt16LE(45, 6);
  centralHeader.writeUInt16LE(0x0800, 8);
  centralHeader.writeUInt16LE(8, 10);
  centralHeader.writeUInt32LE(0xffffffff, 20);
  centralHeader.writeUInt32LE(0xffffffff, 24);
  centralHeader.writeUInt16LE(name.length, 28);
  centralHeader.writeUInt16LE(zip64Extra.length + zip64Data.length, 30);
  const centralRecord = Buffer.concat([
    centralHeader,
    name,
    zip64Extra,
    zip64Data,
  ]);

  const endRecord = Buffer.alloc(22);
  endRecord.writeUInt32LE(0x06054b50, 0);
  endRecord.writeUInt16LE(1, 8);
  endRecord.writeUInt16LE(1, 10);
  endRecord.writeUInt32LE(centralRecord.length, 12);
  endRecord.writeUInt32LE(localRecord.length, 16);

  return Buffer.concat([localRecord, centralRecord, endRecord]);
}

function createCrx3(zipBuffer) {
  const header = Buffer.alloc(12);
  header.write("Cr24", 0, "ascii");
  header.writeUInt32LE(3, 4);
  header.writeUInt32LE(0, 8);
  return Buffer.concat([header, zipBuffer]);
}

function createInvalidDeflateZip(name) {
  const data = "this is not a deflate stream";
  const archive = createZip([{ name, data }]);
  const centralDirectoryOffset = 30 + Buffer.byteLength(name) + data.length;
  archive.writeUInt16LE(8, 8);
  archive.writeUInt16LE(8, centralDirectoryOffset + 10);
  return archive;
}

afterEach(async () => {
  await Promise.all(
    temporaryRoots.splice(0).map((root) =>
      fs.rm(root, {
        recursive: true,
        force: true,
      }),
    ),
  );
});

describe("resolveArchiveEntryPath", () => {
  it("allows contained paths", () => {
    const root = path.resolve(os.tmpdir(), "extension-output");

    expect(resolveArchiveEntryPath(root, "assets/icon.png")).toBe(
      path.join(root, "assets", "icon.png"),
    );
  });

  it.each([
    "../extension-output-evil/payload.js",
    "..\\extension-output-evil\\payload.js",
    "/tmp/payload.js",
    "C:\\payload.js",
  ])("rejects an escaping or absolute entry named %s", (entryName) => {
    const root = path.resolve(os.tmpdir(), "extension-output");

    expect(() => resolveArchiveEntryPath(root, entryName)).toThrow(
      /Unsafe ZIP entry path/,
    );
  });
});

describe("extractZip", () => {
  it("extracts a normal extension archive", async () => {
    const root = await makeTemporaryRoot();
    const archivePath = path.join(root, "extension.zip");
    const destination = path.join(root, "output");
    await fs.writeFile(
      archivePath,
      createZip([
        { name: "manifest.json", data: '{"manifest_version":3}' },
        { name: "scripts/content.js", data: "console.log('loaded');" },
      ]),
    );

    await expect(extractZip(archivePath, destination)).resolves.toBe(
      destination,
    );
    await expect(
      fs.readFile(path.join(destination, "scripts", "content.js"), "utf8"),
    ).resolves.toBe("console.log('loaded');");
  });

  it("does not write a traversal entry into a prefix-matching sibling", async () => {
    const root = await makeTemporaryRoot();
    const archivePath = path.join(root, "traversal.zip");
    const destination = path.join(root, "output");
    const siblingPayload = path.join(root, "output-evil", "payload.js");
    await fs.writeFile(
      archivePath,
      createZip([
        { name: "../output-evil/payload.js", data: "malicious" },
        { name: "manifest.json", data: "{}" },
      ]),
    );

    await expect(extractZip(archivePath, destination)).rejects.toThrow();
    await expect(fs.access(siblingPayload)).rejects.toMatchObject({
      code: "ENOENT",
    });
  });

  it("refuses to extract through a pre-existing symlink", async () => {
    const root = await makeTemporaryRoot();
    const archivePath = path.join(root, "symlink.zip");
    const destination = path.join(root, "output");
    const outside = path.join(root, "outside");
    await fs.mkdir(destination);
    await fs.mkdir(outside);
    await fs.symlink(outside, path.join(destination, "linked"), "dir");
    await fs.writeFile(
      archivePath,
      createZip([{ name: "linked/payload.js", data: "malicious" }]),
    );

    await expect(extractZip(archivePath, destination)).rejects.toThrow(
      /non-directory path/,
    );
    await expect(
      fs.access(path.join(outside, "payload.js")),
    ).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("enforces the entry-count limit", async () => {
    const root = await makeTemporaryRoot();
    const archivePath = path.join(root, "many-files.zip");
    await fs.writeFile(
      archivePath,
      createZip([
        { name: "manifest.json", data: "{}" },
        { name: "extra.js", data: "" },
      ]),
    );

    await expect(
      extractZip(archivePath, path.join(root, "output"), { maxEntries: 1 }),
    ).rejects.toThrow(/1-entry limit/);
  });

  it("rejects duplicate normalized entry paths instead of overwriting", async () => {
    const root = await makeTemporaryRoot();
    const archivePath = path.join(root, "duplicates.zip");
    const destination = path.join(root, "output");
    await fs.writeFile(
      archivePath,
      createZip([
        { name: "manifest.json", data: "first" },
        { name: "./manifest.json", data: "second" },
      ]),
    );

    await expect(extractZip(archivePath, destination)).rejects.toThrow(
      /duplicate normalized path/,
    );
    await expect(
      fs.readFile(path.join(destination, "manifest.json"), "utf8"),
    ).resolves.toBe("first");
  });

  it("does not replace a pre-existing destination file", async () => {
    const root = await makeTemporaryRoot();
    const archivePath = path.join(root, "collision.zip");
    const destination = path.join(root, "output");
    await fs.mkdir(destination);
    await fs.writeFile(path.join(destination, "manifest.json"), "sentinel");
    await fs.writeFile(
      archivePath,
      createZip([{ name: "manifest.json", data: "replacement" }]),
    );

    await expect(extractZip(archivePath, destination)).rejects.toThrow(
      /collides with an existing extracted path/,
    );
    await expect(
      fs.readFile(path.join(destination, "manifest.json"), "utf8"),
    ).resolves.toBe("sentinel");
  });

  it("enforces the compressed archive input limit", async () => {
    const root = await makeTemporaryRoot();
    const archivePath = path.join(root, "input-limit.zip");
    const archive = createZip([{ name: "manifest.json", data: "{}" }]);
    await fs.writeFile(archivePath, archive);

    await expect(
      extractZip(archivePath, path.join(root, "output"), {
        maxArchiveSize: archive.length - 1,
      }),
    ).rejects.toThrow(/input limit/);
  });

  it("enforces per-entry and total uncompressed-size limits", async () => {
    const root = await makeTemporaryRoot();
    const archivePath = path.join(root, "large-files.zip");
    await fs.writeFile(
      archivePath,
      createZip([
        { name: "first.txt", data: "1234" },
        { name: "second.txt", data: "5678" },
      ]),
    );

    await expect(
      extractZip(archivePath, path.join(root, "entry-output"), {
        maxEntrySize: 3,
      }),
    ).rejects.toThrow(/3-byte limit/);

    await expect(
      extractZip(archivePath, path.join(root, "total-output"), {
        maxEntrySize: 10,
        maxTotalSize: 7,
      }),
    ).rejects.toThrow(/7-byte extraction limit/);
  });

  it("rejects entries over 1 MiB that exceed the default 1000:1 compression ratio", async () => {
    const root = await makeTemporaryRoot();
    const archivePath = path.join(root, "compression-bomb.zip");
    const destination = path.join(root, "output");
    await fs.writeFile(
      archivePath,
      createZip([
        {
          name: "large.bin",
          data: Buffer.alloc(1024 * 1024 + 1),
          compress: true,
        },
      ]),
    );

    await expect(extractZip(archivePath, destination)).rejects.toThrow(
      /unsafe compression ratio \(limit 1000:1\)/,
    );
    await expect(
      fs.access(path.join(destination, "large.bin")),
    ).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("applies compression-ratio checks only over 1 MiB and accepts a custom limit", async () => {
    const root = await makeTemporaryRoot();
    const thresholdArchive = path.join(root, "threshold.zip");
    const customArchive = path.join(root, "custom-ratio.zip");
    await fs.writeFile(
      thresholdArchive,
      createZip([
        {
          name: "threshold.bin",
          data: Buffer.alloc(1024 * 1024),
          compress: true,
        },
      ]),
    );
    await fs.writeFile(
      customArchive,
      createZip([
        {
          name: "large.bin",
          data: Buffer.alloc(1024 * 1024 + 1),
          compress: true,
        },
      ]),
    );

    await expect(
      extractZip(thresholdArchive, path.join(root, "threshold-output")),
    ).resolves.toBe(path.join(root, "threshold-output"));
    await expect(
      extractZip(customArchive, path.join(root, "custom-output"), {
        maxCompressionRatio: 2_000,
      }),
    ).resolves.toBe(path.join(root, "custom-output"));
  });

  it("rejects a ZIP64 compressed size that cannot be represented safely", async () => {
    const root = await makeTemporaryRoot();
    const archivePath = path.join(root, "unsafe-compressed-size.zip");
    await fs.writeFile(
      archivePath,
      createZip64WithCompressedSize(BigInt(Number.MAX_SAFE_INTEGER) + 1n),
    );

    await expect(
      extractZip(archivePath, path.join(root, "output")),
    ).rejects.toThrow(/Invalid ZIP entry compressed size/);
  });

  it("removes a partial file when an entry stream fails", async () => {
    const root = await makeTemporaryRoot();
    const archivePath = path.join(root, "corrupt.zip");
    const destination = path.join(root, "output");
    await fs.writeFile(
      archivePath,
      createInvalidDeflateZip("scripts/corrupt.js"),
    );

    await expect(extractZip(archivePath, destination)).rejects.toThrow();
    await expect(
      fs.readdir(path.join(destination, "scripts")),
    ).resolves.toEqual([]);
  });
});

describe("extractCrx", () => {
  it("uses unique temporary storage without overwriting an adjacent ZIP", async () => {
    const root = await makeTemporaryRoot();
    const temporaryDirectory = path.join(root, "temporary");
    const archivePath = path.join(root, "extension.crx");
    const adjacentZipPath = `${archivePath}.zip`;
    const destination = path.join(root, "output");
    const adjacentContents = Buffer.from("do not overwrite me");
    const zip = createZip([{ name: "manifest.json", data: "{}" }]);
    await fs.mkdir(temporaryDirectory);
    vi.spyOn(os, "tmpdir").mockReturnValue(temporaryDirectory);
    await fs.writeFile(archivePath, createCrx3(zip));
    await fs.writeFile(adjacentZipPath, adjacentContents);

    await expect(extractCrx(archivePath, destination)).resolves.toBe(
      destination,
    );
    await expect(fs.readFile(adjacentZipPath)).resolves.toEqual(
      adjacentContents,
    );
    await expect(
      fs.readFile(path.join(destination, "manifest.json"), "utf8"),
    ).resolves.toBe("{}");
    await expect(fs.readdir(temporaryDirectory)).resolves.toEqual([]);
  });

  it("cleans temporary storage when the embedded ZIP is invalid", async () => {
    const root = await makeTemporaryRoot();
    const temporaryDirectory = path.join(root, "temporary");
    const archivePath = path.join(root, "invalid.crx");
    await fs.mkdir(temporaryDirectory);
    vi.spyOn(os, "tmpdir").mockReturnValue(temporaryDirectory);
    await fs.writeFile(archivePath, createCrx3(Buffer.from("not a zip")));

    await expect(
      extractCrx(archivePath, path.join(root, "output")),
    ).rejects.toThrow(/Failed to open ZIP file/);
    await expect(fs.readdir(temporaryDirectory)).resolves.toEqual([]);
  });

  it("rejects an oversized CRX header before copying its payload", async () => {
    const root = await makeTemporaryRoot();
    const archivePath = path.join(root, "oversized-header.crx");
    const header = Buffer.alloc(12);
    header.write("Cr24", 0, "ascii");
    header.writeUInt32LE(3, 4);
    header.writeUInt32LE(32, 8);
    await fs.writeFile(archivePath, Buffer.concat([header, Buffer.alloc(64)]));

    await expect(
      extractCrx(archivePath, path.join(root, "output"), {
        maxCrxHeaderSize: 16,
      }),
    ).rejects.toThrow(/header exceeds the safe limit/);
  });
});

describe("locateExtractedExtensionRoot", () => {
  it("accepts one top-level wrapper directory", async () => {
    const root = await makeTemporaryRoot();
    const wrapper = path.join(root, "project-main", "extension");
    await fs.mkdir(wrapper, { recursive: true });
    await fs.writeFile(path.join(wrapper, "manifest.json"), "{}");

    await expect(locateExtractedExtensionRoot(root)).resolves.toBe(wrapper);
  });

  it("rejects ambiguous nested extension roots", async () => {
    const root = await makeTemporaryRoot();
    await fs.mkdir(path.join(root, "one"));
    await fs.mkdir(path.join(root, "two"));
    await fs.writeFile(path.join(root, "one", "manifest.json"), "{}");
    await fs.writeFile(path.join(root, "two", "manifest.json"), "{}");

    await expect(locateExtractedExtensionRoot(root)).rejects.toThrow(
      /More than one nested extension manifest/,
    );
  });
});
