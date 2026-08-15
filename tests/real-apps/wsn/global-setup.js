const { execFileSync } = require("node:child_process");
const path = require("node:path");

module.exports = () => {
  // Playwright installs a JavaScript transform hook in its setup process.
  // Some converter helpers are serialized with Function#toString, so verify
  // determinism in a clean Node child exactly like the corpus runner does.
  execFileSync(process.execPath, [path.join(__dirname, "verify-corpus.js")], {
    cwd: path.resolve(__dirname, "../../.."),
    stdio: "inherit",
  });
};
