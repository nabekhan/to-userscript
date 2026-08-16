const path = require("node:path");
const { defineConfig, devices } = require("@playwright/test");

const repositoryRoot = path.resolve(__dirname, "../../..");
const suppliedWebUrl = process.env.TO_USERSCRIPT_WEB_URL?.trim();
const webUrl = suppliedWebUrl || "http://127.0.0.1:4174/";

module.exports = defineConfig({
  testDir: __dirname,
  outputDir: path.join(repositoryRoot, "test-results/real-apps/browser-ui"),
  reporter: "list",
  workers: 3,
  timeout: 120_000,
  expect: { timeout: 15_000 },
  webServer: suppliedWebUrl
    ? undefined
    : {
        command:
          "npm run web:build && npm run web:preview -- --host 127.0.0.1 --port 4174 --strictPort",
        url: webUrl,
        reuseExistingServer: true,
        timeout: 30_000,
      },
  use: {
    locale: "en-CA",
    timezoneId: "America/Edmonton",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    {
      name: "convert-through-browser-ui",
      testMatch: "ui-conversion.setup.js",
      use: { ...devices["Desktop Chrome"] },
    },
    {
      name: "chromium",
      testMatch: "runtime*.spec.js",
      dependencies: ["convert-through-browser-ui"],
      use: { ...devices["Desktop Chrome"] },
    },
    {
      name: "firefox",
      testMatch: "runtime*.spec.js",
      dependencies: ["convert-through-browser-ui"],
      use: { ...devices["Desktop Firefox"] },
    },
    {
      name: "webkit",
      testMatch: "runtime*.spec.js",
      dependencies: ["convert-through-browser-ui"],
      use: { ...devices["Desktop Safari"] },
    },
  ],
});
