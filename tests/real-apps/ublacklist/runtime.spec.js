const { test, expect } = require("@playwright/test");
const fs = require("node:fs/promises");
const path = require("node:path");
const {
  quoid48ManagerEmulatorSource,
} = require("../../fixtures/e2e/quoid48ManagerEmulator");

const REPOSITORY_ROOT = path.resolve(__dirname, "../../..");
const SEARCH_URL = "https://www.google.com/search?q=ublacklist-fixture";
const RESULT_SELECTOR = "#search .Ww4FFb";
const MANAGER_STORAGE_KEY = "__to_userscript_quoid_4_8_emulated_values__";

let compatibilityReport;
let extensionId;
let fixtureHtml;
let generatedUserscript;

function buildInitScript(managerValues = {}) {
  return `${quoid48ManagerEmulatorSource}
try {
  localStorage.setItem(${JSON.stringify(MANAGER_STORAGE_KEY)}, ${JSON.stringify(
    JSON.stringify(managerValues),
  )});
} catch {}
globalThis.__runEmulatedUserscriptAtDocumentStart(() => {
${generatedUserscript}
});`;
}

function localStorageKey(logicalKey) {
  return `__to_userscript_storage__:${extensionId}:local:${logicalKey}`;
}

async function setupPage(page, managerValues = {}) {
  const pageErrors = [];
  page.on("pageerror", (error) => {
    pageErrors.push(error.message);
    if (process.env.DEBUG_UBLIST_RUNTIME) {
      console.error(`[ublacklist pageerror] ${error.stack}`);
    }
  });
  if (process.env.DEBUG_UBLIST_RUNTIME) {
    page.on("console", (message) =>
      console.error(`[ublacklist console:${message.type()}] ${message.text()}`),
    );
  }
  await page.route("https://www.google.com/**", (route) =>
    route.fulfill({
      status: 200,
      contentType: "text/html; charset=utf-8",
      headers: { "cache-control": "no-store" },
      body: fixtureHtml,
    }),
  );
  await page.addInitScript({ content: buildInitScript(managerValues) });
  await page.goto(SEARCH_URL, { waitUntil: "load" });
  return pageErrors;
}

test.describe("uBlacklist 10.0.2 converted runtime", () => {
  test.beforeAll(async () => {
    generatedUserscript = await fs.readFile(
      path.join(
        REPOSITORY_ROOT,
        "tests/corpus/.cache/output/ublacklist/quoid.user.js",
      ),
      "utf8",
    );
    compatibilityReport = JSON.parse(
      await fs.readFile(
        path.join(
          REPOSITORY_ROOT,
          "tests/corpus/.cache/reports/ublacklist/quoid.compatibility.json",
        ),
        "utf8",
      ),
    );
    fixtureHtml = await fs.readFile(
      path.join(__dirname, "google-search.html"),
      "utf8",
    );
    const identityMatch = generatedUserscript.match(/"_id":"([^"]+)"/u);
    if (!identityMatch)
      throw new Error("Generated uBlacklist identity missing");
    extensionId = identityMatch[1];
  });

  test.beforeEach(async ({}, testInfo) => {
    testInfo.annotations.push(
      {
        type: "real-application",
        description:
          "Pinned official uBlacklist 10.0.2 Chrome release running from the unchanged generated corpus artifact",
      },
      {
        type: "manager-emulation",
        description:
          "Playwright browser-engine coverage with async Quoid 4.8 GM emulation; not real Quoid or Safari",
      },
      {
        type: "known-blockers",
        description:
          "The complete extension remains blocked by alarms, service-worker lifecycle, declarativeNetRequest, identity, scripting, and unlimitedStorage",
      },
    );
  });

  test("recognizes results and adds functional foreground controls", async ({
    page,
  }) => {
    const pageErrors = await setupPage(page);

    await expect(
      page.locator(`${RESULT_SELECTOR}[data-ub-result]`),
    ).toHaveCount(3);
    await expect(page.locator(`${RESULT_SELECTOR} .ub-button`)).toHaveCount(3);
    await expect(page.locator(`${RESULT_SELECTOR}[data-ub-block]`)).toHaveCount(
      0,
    );

    expect(pageErrors).toEqual([]);
  });

  test("blocks stored domains, reveals them, and filters dynamic results", async ({
    page,
  }) => {
    const pageErrors = await setupPage(page, {
      [localStorageKey("blacklist")]: "*://*.example.com/*",
    });
    const blockedResults = page.locator(
      `${RESULT_SELECTOR}[data-fixture-domain="example.com"]`,
    );
    const keptResult = page.locator(
      `${RESULT_SELECTOR}[data-fixture-domain="example.org"]`,
    );

    await expect(blockedResults).toHaveCount(2);
    for (const result of await blockedResults.all()) {
      await expect(result).toHaveAttribute("data-ub-block", "1");
      await expect(result).toBeHidden();
    }
    await expect(keptResult).toBeVisible();
    await expect(keptResult).not.toHaveAttribute("data-ub-block");

    const control = page.locator(".ub-control");
    // uBlacklist intentionally hides the host and restores visibility on the
    // shadow button so the fixed overlay does not create a large hit target.
    await expect(control.locator("button")).toBeVisible();
    await expect(control.locator("span")).toHaveText("2");
    await control.locator("button").click();
    for (const result of await blockedResults.all()) {
      await expect(result).toBeVisible();
    }

    await page.locator("#search").evaluate((search) => {
      const result = document.createElement("article");
      result.className = "Ww4FFb";
      result.dataset.fixtureDomain = "example.com-dynamic";
      result.innerHTML =
        '<div class="yuRUbf"><a href="https://example.com/dynamic"><h3>Dynamic result</h3></a></div>';
      search.appendChild(result);
    });
    const dynamicResult = page.locator(
      `${RESULT_SELECTOR}[data-fixture-domain="example.com-dynamic"]`,
    );
    await expect(dynamicResult).toHaveAttribute("data-ub-block", "1");
    await expect(control.locator("span")).toHaveText("3");

    expect(pageErrors).toEqual([]);
  });

  test("exposes the packaged dynamic-module boundary when opening the add dialog", async ({
    page,
  }) => {
    const pageErrors = await setupPage(page);
    const exampleResult = page
      .locator(`${RESULT_SELECTOR}[data-fixture-domain="example.com"]`)
      .first();

    await expect(exampleResult.locator(".ub-button button")).toBeVisible();
    await exampleResult.locator(".ub-button button").click();
    await expect
      .poll(() =>
        pageErrors.some((message) => /browser|chrome|runtime/iu.test(message)),
      )
      .toBe(true);
    await expect(page.getByTestId("block-dialog-action-button")).toHaveCount(0);

    const packagedResourceFinding = compatibilityReport.findings.find(
      ({ capability }) => capability === "webAccessibleResources",
    );
    expect(packagedResourceFinding?.status).toBe("partial");
  });

  test("reports the complete extension honestly as blocked", async () => {
    const requiredUnsupported = compatibilityReport.findings
      .filter(({ required, status }) => required && status === "unsupported")
      .map(({ capability }) => capability)
      .sort();
    expect(compatibilityReport.viability).toBe("blocked");
    expect(requiredUnsupported).toEqual([
      "alarms",
      "background.serviceWorker",
      "declarativeNetRequest",
      "identity",
      "scripting",
      "unlimitedStorage",
    ]);
  });
});
