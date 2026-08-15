const { zipSync, strToU8 } = require("fflate");

let archive;

beforeAll(async () => {
  archive = await import("../../src/browser/archive.js");
});

function makeCrx3(zipBytes, header = new Uint8Array([1, 2, 3, 4])) {
  const output = new Uint8Array(12 + header.length + zipBytes.length);
  output.set([0x43, 0x72, 0x32, 0x34], 0);
  const view = new DataView(output.buffer);
  view.setUint32(4, 3, true);
  view.setUint32(8, header.length, true);
  output.set(header, 12);
  output.set(zipBytes, 12 + header.length);
  return output;
}

function makeCrx2(zipBytes) {
  const publicKey = new Uint8Array([1, 2, 3]);
  const signature = new Uint8Array([4, 5]);
  const output = new Uint8Array(
    16 + publicKey.length + signature.length + zipBytes.length,
  );
  output.set([0x43, 0x72, 0x32, 0x34], 0);
  const view = new DataView(output.buffer);
  view.setUint32(4, 2, true);
  view.setUint32(8, publicKey.length, true);
  view.setUint32(12, signature.length, true);
  output.set(publicKey, 16);
  output.set(signature, 16 + publicKey.length);
  output.set(zipBytes, 16 + publicKey.length + signature.length);
  return output;
}

describe("browser archive intake", () => {
  it("finds and strips a single wrapper directory", () => {
    const zip = zipSync({
      "wrapped/manifest.json": strToU8('{"name":"Wrapped","version":"1"}'),
      "wrapped/content.js": strToU8("globalThis.wrapped = true;"),
      "__MACOSX/noise": strToU8("noise"),
    });
    const result = archive.unpackExtensionArchive(zip);

    expect(result.container).toBe("zip");
    expect(result.root).toBe("wrapped");
    expect([...result.files.keys()].sort()).toEqual([
      "content.js",
      "manifest.json",
    ]);
  });

  it("extracts a CRX3 ZIP payload without claiming signature verification", () => {
    const zip = zipSync({
      "manifest.json": strToU8('{"name":"CRX","version":"1"}'),
    });
    const result = archive.unpackExtensionArchive(makeCrx3(zip));

    expect(result.container).toBe("crx3");
    expect(result.files.has("manifest.json")).toBe(true);
    expect(result.warnings.join(" ")).toMatch(/signature was not verified/i);
  });

  it("extracts a legacy CRX2 ZIP payload", () => {
    const zip = zipSync({
      "manifest.json": strToU8('{"name":"Legacy CRX","version":"1"}'),
    });
    const result = archive.unpackExtensionArchive(makeCrx2(zip));

    expect(result.container).toBe("crx2");
    expect(result.files.has("manifest.json")).toBe(true);
  });

  it.each([
    "../manifest.json",
    "/manifest.json",
    "C:/manifest.json",
    "a\\manifest.json",
  ])("rejects unsafe archive path %s", (filePath) => {
    expect(() => archive.normalizeBrowserPath(filePath)).toThrow();
  });

  it("rejects ambiguous archives containing multiple extensions", () => {
    const zip = zipSync({
      "one/manifest.json": strToU8('{"name":"One"}'),
      "two/manifest.json": strToU8('{"name":"Two"}'),
    });
    expect(() => archive.unpackExtensionArchive(zip)).toThrow(
      /more than one extension manifest/i,
    );
  });

  it("enforces declared expanded-size limits before conversion", () => {
    const zip = zipSync({
      "manifest.json": strToU8('{"name":"Large"}'),
      "large.bin": new Uint8Array(64),
    });
    expect(() =>
      archive.unpackExtensionArchive(zip, {
        ...archive.BROWSER_ARCHIVE_LIMITS,
        maxEntryBytes: 32,
      }),
    ).toThrow(/too large/i);
  });
});
