const { test, expect } = require("@playwright/test");
const fs = require("node:fs/promises");
const path = require("node:path");
const {
  buildManagerEmulatedInitScript,
} = require("../../fixtures/e2e/quoid48ManagerEmulator");

const REPOSITORY_ROOT = path.resolve(__dirname, "../../..");
const SEARCH_URL = "https://www.google.com/search?q=keyboard-fixture";
const RESULT_SELECTOR = "#search .r > a:first-of-type";
const FOCUSED_CLASS = "wsn-google-focused-link";

let compatibilityReport;
let fixtureHtml;
let generatedUserscript;

async function expectFocusedResult(page, index) {
  await expect
    .poll(async () => {
      return page.locator(RESULT_SELECTOR).evaluateAll(
        (links, { focusedClass }) => ({
          activeIndex: links.indexOf(document.activeElement),
          highlighted: links.map((link) =>
            link.classList.contains(focusedClass),
          ),
        }),
        { focusedClass: FOCUSED_CLASS },
      );
    })
    .toEqual({
      activeIndex: index,
      highlighted: [0, 1, 2].map((candidate) => candidate === index),
    });
}

test.describe("Web Search Navigator 0.5.2 converted runtime", () => {
  test.beforeAll(async () => {
    generatedUserscript = await fs.readFile(
      path.join(
        REPOSITORY_ROOT,
        "tests/corpus/.cache/output/web-search-navigator/quoid.user.js",
      ),
      "utf8",
    );
    compatibilityReport = JSON.parse(
      await fs.readFile(
        path.join(
          REPOSITORY_ROOT,
          "tests/corpus/.cache/reports/web-search-navigator/quoid.compatibility.json",
        ),
        "utf8",
      ),
    );
    fixtureHtml = await fs.readFile(
      path.join(__dirname, "google-search.html"),
      "utf8",
    );
  });

  test.beforeEach(async ({ page }, testInfo) => {
    testInfo.annotations.push(
      {
        type: "real-application",
        description:
          "Pinned Web Search Navigator 0.5.2 source running from its unchanged generated corpus artifact",
      },
      {
        type: "manager-emulation",
        description:
          "Playwright browser-engine coverage with async Quoid 4.8 GM emulation; not real Quoid or Safari",
      },
      {
        type: "known-blockers",
        description:
          "The static report remains blocked by extension-only permissions, scripting, tabs/events, and webNavigation APIs",
      },
    );

    if (process.env.DEBUG_WSN_RUNTIME) {
      page.on("pageerror", (error) =>
        console.error(`[wsn pageerror] ${error.stack}`),
      );
      page.on("console", (message) =>
        console.error(`[wsn console:${message.type()}] ${message.text()}`),
      );
    }

    await page.route("https://www.google.com/**", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "text/html; charset=utf-8",
        headers: { "cache-control": "no-store" },
        body: fixtureHtml,
      });
    });
    await page.addInitScript({
      content: buildManagerEmulatedInitScript(generatedUserscript),
    });
  });

  test("supports foreground result and search-box keyboard behavior", async ({
    page,
  }) => {
    const requiredUnsupported = compatibilityReport.findings
      .filter(({ required, status }) => required && status === "unsupported")
      .map(({ capability }) => capability)
      .sort();
    expect(compatibilityReport.viability).toBe("blocked");
    expect(requiredUnsupported).toEqual([
      "permissions",
      "runtime.other",
      "scripting",
      "tabs",
      "tabs.events",
      "webNavigation",
    ]);

    await page.goto(SEARCH_URL, { waitUntil: "load" });
    await expectFocusedResult(page, 0);
    await expect
      .poll(() =>
        page.evaluate(() =>
          [...document.querySelectorAll("style")].some((style) =>
            style.textContent.includes("--result-outline"),
          ),
        ),
      )
      .toBe(true);
    expect(
      await page.evaluate(() => window.__QUOID_4_8_MANAGER_EMULATION__),
    ).toMatchObject({ emulated: true, realSafari: false, version: "4.8" });

    await page.keyboard.press("j");
    await expectFocusedResult(page, 1);
    await page.keyboard.press("k");
    await expectFocusedResult(page, 0);

    await page.keyboard.press("j");
    await expectFocusedResult(page, 1);
    await page.keyboard.press("Enter");
    await page.waitForURL(`${SEARCH_URL}#result-two`);

    await expect
      .poll(async () =>
        page.evaluate(() => {
          const managerValues = JSON.parse(
            localStorage.getItem(
              "__to_userscript_quoid_4_8_emulated_values__",
            ) || "{}",
          );
          const localEntries = Object.entries(managerValues).filter(([key]) =>
            key.includes(":local:"),
          );
          return Object.fromEntries(
            localEntries.map(([key, value]) => [
              key.split(":local:")[1],
              value,
            ]),
          );
        }),
      )
      .toEqual({ lastFocusedIndex: 1, lastQueryUrl: SEARCH_URL });

    await page.goto(SEARCH_URL);
    await page.reload({ waitUntil: "load" });
    await expectFocusedResult(page, 1);

    await page.keyboard.press("k");
    await expectFocusedResult(page, 0);
    await page.keyboard.press("/");
    const searchInput = page.locator('form[role="search"] [name="q"]');
    await expect(searchInput).toBeFocused();
    await expect
      .poll(() =>
        searchInput.evaluate((input) => ({
          start: input.selectionStart,
          end: input.selectionEnd,
          length: input.value.length,
        })),
      )
      .toEqual({ start: 0, end: 16, length: 16 });
  });
});
