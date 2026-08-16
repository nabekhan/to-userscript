const { test, expect } = require("@playwright/test");
const crypto = require("node:crypto");
const fs = require("node:fs/promises");
const path = require("node:path");
const {
  buildManagerEmulatedInitScript,
} = require("../../fixtures/e2e/quoid48ManagerEmulator");

const REPOSITORY_ROOT = path.resolve(__dirname, "../../..");
const WATCH_URL = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";
const OUTPUT_PATH = path.join(
  REPOSITORY_ROOT,
  "tests/corpus/.cache/output/return-youtube-dislike/quoid.user.js",
);
const REPORT_PATH = path.join(
  REPOSITORY_ROOT,
  "tests/corpus/.cache/reports/return-youtube-dislike/quoid.compatibility.json",
);

let compatibilityReport;
let fixtureHtml;
let generatedUserscript;
let outputSha256;
let startupMarker;

function sha256(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

async function setupWatchPage(page) {
  const apiRequests = [];
  const consoleDiagnostics = [];
  const pageErrors = [];
  const missingResourceRequests = [];

  page.on("console", (message) => {
    if (["warning", "error"].includes(message.type())) {
      consoleDiagnostics.push({ type: message.type(), text: message.text() });
    }
  });
  page.on("pageerror", (error) => pageErrors.push(error.message));

  await page.route("https://www.youtube.com/**", (route) => {
    const requestUrl = new URL(route.request().url());
    if (requestUrl.pathname === "/menu-fixer.js") {
      missingResourceRequests.push(requestUrl.href);
      return route.fulfill({
        status: 404,
        contentType: "application/javascript; charset=utf-8",
        headers: { "cache-control": "no-store" },
        body: "",
      });
    }

    return route.fulfill({
      status: 200,
      contentType: "text/html; charset=utf-8",
      headers: { "cache-control": "no-store" },
      body: fixtureHtml,
    });
  });

  await page.route("https://returnyoutubedislikeapi.com/**", (route) => {
    const requestUrl = new URL(route.request().url());
    apiRequests.push(requestUrl.href);
    const body =
      requestUrl.pathname === "/configs/selectors"
        ? {}
        : {
            id: "dQw4w9WgXcQ",
            likes: 1234,
            dislikes: 567,
            rating: 3.7,
            viewCount: 10000,
          };

    return route.fulfill({
      status: 200,
      contentType: "application/json; charset=utf-8",
      headers: {
        "access-control-allow-origin": "*",
        "cache-control": "no-store",
      },
      body: JSON.stringify(body),
    });
  });

  await page.addInitScript({
    content: buildManagerEmulatedInitScript(generatedUserscript),
  });
  await page.goto(WATCH_URL, { waitUntil: "load" });

  return {
    apiRequests,
    consoleDiagnostics,
    missingResourceRequests,
    pageErrors,
  };
}

test.describe("Return YouTube Dislike 4.0.4 converted runtime", () => {
  test.beforeAll(async () => {
    [generatedUserscript, compatibilityReport, fixtureHtml] = await Promise.all(
      [
        fs.readFile(OUTPUT_PATH, "utf8"),
        fs.readFile(REPORT_PATH, "utf8").then(JSON.parse),
        fs.readFile(path.join(__dirname, "youtube-watch.html"), "utf8"),
      ],
    );

    outputSha256 = sha256(generatedUserscript);
    expect(outputSha256).toMatch(/^[a-f0-9]{64}$/u);
    const markerMatch = generatedUserscript.match(
      /const TO_USERSCRIPT_STARTUP_MARKER = "([^"]+)"/u,
    );
    expect(markerMatch).not.toBeNull();
    startupMarker = markerMatch[1];
    expect(generatedUserscript).toContain(
      `const TO_USERSCRIPT_COMPATIBILITY_REPORT = Object.freeze(${JSON.stringify(
        compatibilityReport,
      )});`,
    );
  });

  test.beforeEach(async ({}, testInfo) => {
    testInfo.annotations.push(
      {
        type: "real-application",
        description:
          "Pinned official Return YouTube Dislike 4.0.4 Chrome release running from the unchanged generated corpus artifact",
      },
      {
        type: "manager-emulation",
        description:
          "Playwright browser-engine coverage with async Quoid 4.8 GM emulation; not real Quoid or Safari",
      },
      {
        type: "scope",
        description:
          "Controlled YouTube watch DOM and routed public vote API; this proves only the foreground dislike-count/rate-bar slice",
      },
      {
        type: "known-blockers",
        description:
          "The complete extension remains blocked by action, service-worker, external messaging, identity, lifecycle, runtime, and tab-messaging gaps",
      },
    );
  });

  test("renders its real dislike count and ratio bar from a routed API response", async ({
    page,
  }, testInfo) => {
    const observations = await setupWatchPage(page);
    const dislikeText = page.locator(
      "#segmented-dislike-button .yt-spec-button-shape-next__button-text-content",
    );

    await expect(dislikeText).toHaveText("567");
    await expect(page.locator("#ryd-bar-container")).toHaveCount(1);
    await expect
      .poll(() =>
        page
          .locator("#ryd-bar")
          .evaluate((element) => Number.parseFloat(element.style.width)),
      )
      .toBeCloseTo((1234 / (1234 + 567)) * 100, 4);
    await expect
      .poll(() =>
        observations.apiRequests.some((requestUrl) => {
          const url = new URL(requestUrl);
          return (
            url.pathname === "/votes" &&
            url.searchParams.get("videoId") === "dQw4w9WgXcQ" &&
            url.searchParams.get("likeCount") === "1234"
          );
        }),
      )
      .toBe(true);
    await expect
      .poll(() =>
        page.evaluate((marker) => document[marker]?.state, startupMarker),
      )
      .toBe("complete");

    expect(observations.missingResourceRequests).toEqual([
      "https://www.youtube.com/menu-fixer.js",
    ]);
    expect(observations.pageErrors).toEqual([]);
    expect(
      observations.consoleDiagnostics.some(({ text }) =>
        text.includes("Asset not found for menu-fixer.js"),
      ),
    ).toBe(true);

    await testInfo.attach("return-youtube-dislike-runtime.json", {
      body: Buffer.from(
        JSON.stringify(
          {
            apiRequests: observations.apiRequests,
            engine: testInfo.project.name,
            manager: "Quoid 4.8 API emulation (not real Quoid)",
            missingResourceRequests: observations.missingResourceRequests,
            outputSha256,
            renderedDislikes: await dislikeText.textContent(),
          },
          null,
          2,
        ),
      ),
      contentType: "application/json",
    });
  });

  test("keeps the stale packaged resources and full-extension blockers explicit", async () => {
    expect(compatibilityReport.viability).toBe("blocked");
    const requiredUnsupported = compatibilityReport.findings
      .filter(({ required, status }) => required && status === "unsupported")
      .map(({ capability }) => capability)
      .sort();
    expect(requiredUnsupported).toEqual([
      "action",
      "background.serviceWorker",
      "externalMessaging",
      "identity",
      "runtime.lifecycle",
      "runtime.other",
      "tabs.messaging",
    ]);

    const packagedResources = compatibilityReport.findings.find(
      ({ capability }) => capability === "webAccessibleResources",
    );
    expect(packagedResources?.status).toBe("partial");
    expect(
      packagedResources.evidence
        .filter(({ kind }) => kind === "missing-packaged-resource")
        .map(({ value }) => value),
    ).toEqual(["menu-fixer.js", "ryd.script.js"]);
  });
});
