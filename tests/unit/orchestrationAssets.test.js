const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const template = fs.readFileSync(
  path.join(__dirname, "../../src/templates/orchestration.template.js"),
  "utf8",
);

function loadAssetRuntime(assets) {
  const start = template.indexOf("function _base64ToBlob");
  const end = template.indexOf("function _matchGlobPattern");
  if (start < 0 || end < 0) throw new Error("Asset runtime markers not found");
  const context = vm.createContext({
    Blob,
    CAN_USE_BLOB_CSP: false,
    EXTENSION_ASSETS_MAP: assets,
    TextEncoder,
    URL,
    _warn: () => {},
    atob,
    btoa,
  });
  vm.runInContext(
    `${template.slice(start, end)}\nglobalThis.__asset = { _createAssetUrl, _getMimeTypeFromPath, _isTextAsset };`,
    context,
  );
  return context.__asset;
}

describe("generated asset URL runtime", () => {
  it("encodes Unicode text assets as UTF-8 instead of throwing in btoa", () => {
    const runtime = loadAssetRuntime({
      "greeting.json": '{"message":"café 👋"}',
    });
    const url = runtime._createAssetUrl("greeting.json");
    const base64 = url.slice(url.indexOf(",") + 1);

    expect(url).toMatch(/^data:application\/json;base64,/);
    expect(Buffer.from(base64, "base64").toString("utf8")).toBe(
      '{"message":"café 👋"}',
    );
  });

  it("treats module JavaScript as text with a JavaScript MIME type", () => {
    const runtime = loadAssetRuntime({ "module.mjs": "export default '✓';" });

    expect(runtime._isTextAsset("mjs")).toBe(true);
    expect(runtime._getMimeTypeFromPath("module.mjs")).toBe("text/javascript");
    expect(runtime._createAssetUrl("module.mjs")).toMatch(
      /^data:text\/javascript;base64,/,
    );
  });
});
