const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { getIcon, MAX_ICON_BYTES } = require("../../src/getIcon");

describe("extension icon loading", () => {
  let root;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "to-userscript-icon-"));
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("encodes a bounded packaged icon", () => {
    fs.writeFileSync(path.join(root, "icon.png"), Buffer.from([1, 2, 3]));
    expect(getIcon({ icons: { 48: "/icon.png" } }, root)).toBe(
      "data:image/png;base64,AQID",
    );
  });

  it("rejects an oversized icon before reading it", () => {
    const iconPath = path.join(root, "icon.png");
    fs.closeSync(fs.openSync(iconPath, "w"));
    fs.truncateSync(iconPath, MAX_ICON_BYTES + 1);

    expect(getIcon({ icons: { 48: "icon.png" } }, root)).toBeNull();
  });
});
