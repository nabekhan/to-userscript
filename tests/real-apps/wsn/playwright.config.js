const { defineConfig, devices } = require("@playwright/test");
const path = require("node:path");

const repositoryRoot = path.resolve(__dirname, "../../..");

module.exports = defineConfig({
  testDir: __dirname,
  testMatch: "runtime.spec.js",
  globalSetup: path.join(__dirname, "global-setup.js"),
  outputDir: path.join(repositoryRoot, "test-results/real-apps/wsn"),
  reporter: "list",
  forbidOnly: true,
  workers: 1,
  use: {
    locale: "en-CA",
    timezoneId: "America/Edmonton",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    video: "retain-on-failure",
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
