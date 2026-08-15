const path = require("node:path");
const { defineConfig, devices } = require("@playwright/test");

module.exports = defineConfig({
  testDir: __dirname,
  testMatch: "runtime.spec.js",
  outputDir: path.join(__dirname, "../../../test-results/real-apps-blocked"),
  reporter: "list",
  fullyParallel: false,
  workers: 1,
  timeout: 90_000,
  use: {
    locale: "en-CA",
    timezoneId: "America/Edmonton",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    video: "off",
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
    {
      name: "firefox",
      use: { ...devices["Desktop Firefox"] },
    },
    {
      name: "webkit",
      use: { ...devices["Desktop Safari"] },
    },
  ],
});
