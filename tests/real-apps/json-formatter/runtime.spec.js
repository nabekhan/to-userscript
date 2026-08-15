const { test, expect } = require("@playwright/test");
const fs = require("node:fs/promises");
const http = require("node:http");
const path = require("node:path");
const {
  buildManagerEmulatedInitScript,
} = require("../../fixtures/e2e/quoid48ManagerEmulator");

const repositoryRoot = path.resolve(__dirname, "../../..");
const generatedUserscriptPath = path.join(
  repositoryRoot,
  "tests/corpus/.cache/output/json-formatter/quoid.user.js",
);
const sampleJson = {
  person: {
    name: "Ada Lovelace",
    languages: ["JavaScript", "Python"],
  },
  active: true,
  count: 3,
};

test.describe("JSON Formatter 2.2.0 converted for Quoid", () => {
  let baseUrl;
  let generatedUserscript;
  let server;

  test.beforeAll(async () => {
    generatedUserscript = await fs.readFile(generatedUserscriptPath, "utf8");
    server = http.createServer((request, response) => {
      const requestUrl = new URL(request.url, "http://127.0.0.1");
      response.statusCode = 200;
      response.setHeader("Cache-Control", "no-store");
      response.setHeader("Content-Type", "text/html; charset=utf-8");

      if (requestUrl.pathname === "/sample") {
        response.end(
          `<!doctype html><html><head><meta charset="utf-8"><title>JSON fixture</title></head><body><pre>${JSON.stringify(sampleJson)}</pre></body></html>`,
        );
        return;
      }

      response.end(
        '<!doctype html><html><head><meta charset="utf-8"><title>Ordinary fixture</title></head><body><main>ordinary HTML remains untouched</main></body></html>',
      );
    });
    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    const address = server.address();
    baseUrl = `http://127.0.0.1:${address.port}`;
  });

  test.afterAll(async () => {
    if (!server) return;
    await new Promise((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  });

  test.beforeEach(async ({ page }, testInfo) => {
    testInfo.annotations.push(
      {
        type: "manager-emulation",
        description:
          "Quoid 4.8 GM surface emulated in Playwright; not real Quoid or Safari",
      },
      {
        type: "static-blockers",
        description:
          "contentScripts.fallbackOrigins and unlimitedStorage; neither is exercised by this HTTP foreground smoke",
      },
    );
    await page.addInitScript({
      content: buildManagerEmulatedInitScript(generatedUserscript),
    });
  });

  test("formats JSON, applies CSS, persists defaults, and keeps controls interactive", async ({
    page,
  }) => {
    const pageErrors = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));

    await page.goto(`${baseUrl}/sample`, { waitUntil: "load" });
    const container = page.locator(".JF_json-container");
    await expect(container).toBeVisible();

    await expect(page.locator(".json-key")).toContainText([
      "person",
      "name",
      "languages",
      "active",
      "count",
    ]);
    await expect(page.locator(".json-string")).toContainText([
      "Ada Lovelace",
      "JavaScript",
      "Python",
    ]);
    await expect(page.locator(".json-number")).toContainText("3");

    const manifestCss = await container.evaluate((element) => {
      const style = getComputedStyle(element);
      return { fontFamily: style.fontFamily, padding: style.padding };
    });
    expect(manifestCss.fontFamily).toContain("Consolas");
    expect(manifestCss.padding).toBe("4px");

    const storedValues = await page.evaluate(() =>
      localStorage.getItem("__to_userscript_quoid_4_8_emulated_values__"),
    );
    expect(storedValues).toContain("JSON_FORMATTER_OPTIONS");

    await page.locator("#toggle_toolbar").click();
    await expect(page.locator("#json_toolbar")).toBeVisible();
    await page.locator("#open_raw").click();
    await expect(page.locator("#raw")).toBeVisible();
    await expect(page.locator("#parsed")).toBeHidden();
    await expect(page.locator("#raw")).toContainText("Ada Lovelace");

    await page.locator("#open_parsed").click();
    await page.keyboard.press("[");
    await expect
      .poll(() => page.locator(".JF_json-container .hide").count())
      .toBeGreaterThan(0);
    await page.keyboard.press("]");
    await expect(page.locator(".JF_json-container .hide")).toHaveCount(0);

    expect(pageErrors).toEqual([]);
  });

  test("leaves an ordinary non-JSON document unchanged", async ({ page }) => {
    await page.goto(`${baseUrl}/ordinary`, { waitUntil: "load" });

    await expect(page.locator("main")).toHaveText(
      "ordinary HTML remains untouched",
    );
    await expect(page.locator("main")).toBeVisible();
    await expect(page.locator(".JF_json-container")).toHaveCount(0);
  });
});
