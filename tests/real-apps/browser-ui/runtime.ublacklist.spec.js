const { test, expect } = require("@playwright/test");
const fs = require("node:fs/promises");
const path = require("node:path");
const {
  quoid48ManagerEmulatorSource,
} = require("../../fixtures/e2e/quoid48ManagerEmulator");
const {
  readBrowserUiArtifact,
} = require("../../fixtures/e2e/browserUiConversionPipeline");

const SEARCH_URL = "https://www.google.com/search?q=ublacklist-fixture";
const RESULT_SELECTOR = "#search .Ww4FFb";
const MANAGER_STORAGE_KEY = "__to_userscript_quoid_4_8_emulated_values__";

let artifact;
let extensionId;
let fixtureHtml;

function buildInitScript(managerValues = {}) {
  return `${quoid48ManagerEmulatorSource}
try {
  localStorage.setItem(${JSON.stringify(MANAGER_STORAGE_KEY)}, ${JSON.stringify(
    JSON.stringify(managerValues),
  )});
} catch {}
globalThis.__runEmulatedUserscriptAtDocumentStart(() => {
${artifact.userscript}
});`;
}

function localStorageKey(logicalKey) {
  return `__to_userscript_storage__:${extensionId}:local:${logicalKey}`;
}

async function setupPage(page, managerValues = {}) {
  const pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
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

test.describe("uBlacklist downloaded from the browser converter", () => {
  test.beforeAll(async () => {
    [artifact, fixtureHtml] = await Promise.all([
      readBrowserUiArtifact("ublacklist"),
      fs.readFile(
        path.resolve(__dirname, "../ublacklist/google-search.html"),
        "utf8",
      ),
    ]);
    const identityMatch = artifact.userscript.match(/"_id":"([^"]+)"/u);
    if (!identityMatch)
      throw new Error("Downloaded uBlacklist identity missing");
    extensionId = identityMatch[1];
  });

  test.beforeEach(async ({}, testInfo) => {
    testInfo.annotations.push(
      {
        type: "artifact-provenance",
        description: `Exact browser UI download ${artifact.receipt.downloads.userscript.sha256}`,
      },
      {
        type: "manager-emulation",
        description:
          "Quoid 4.8 GM surface emulated in Playwright; not real Quoid or Safari",
      },
    );
  });

  test("discovers Google results and adds its foreground controls", async ({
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

  test("filters stored and dynamically inserted blocked domains", async ({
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

    const control = page.locator(".ub-control");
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
});
