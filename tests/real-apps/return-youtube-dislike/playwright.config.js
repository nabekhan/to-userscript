const path = require("node:path");
const { defineConfig, devices } = require("@playwright/test");

const repositoryRoot = path.resolve(__dirname, "../../..");

module.exports = defineConfig({
  testDir: __dirname,
  testMatch: "runtime.spec.js",
  outputDir: path.join(
    repositoryRoot,
    "test-results/real-apps/return-youtube-dislike",
  ),
  globalSetup: require.resolve("./global-setup"),
  reporter: "list",
  workers: 3,
  timeout: 45_000,
  use: {
    locale: "en-CA",
    timezoneId: "America/Edmonton",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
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
