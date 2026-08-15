const { defineConfig, devices } = require("@playwright/test");

module.exports = defineConfig({
  testDir: "./tests/e2e",
  // Keep engine-emulation artifacts below their own directory. Other focused
  // harnesses persist independent observations under sibling paths.
  outputDir: "test-results/manager-emulation",
  reporter: "list",
  forbidOnly: false,
  workers: 2,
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
