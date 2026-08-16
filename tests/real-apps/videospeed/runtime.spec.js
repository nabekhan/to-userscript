const { test, expect } = require("@playwright/test");
const crypto = require("node:crypto");
const fs = require("node:fs/promises");
const path = require("node:path");
const {
  buildManagerEmulatedInitScript,
} = require("../../fixtures/e2e/quoid48ManagerEmulator");

const REPOSITORY_ROOT = path.resolve(__dirname, "../../..");
const FIXTURE_URL = "https://videospeed.test/runtime";
const OUTPUT_PATH = path.join(
  REPOSITORY_ROOT,
  "tests/corpus/.cache/output/video-speed-controller/quoid.user.js",
);
const REPORT_PATH = path.join(
  REPOSITORY_ROOT,
  "tests/corpus/.cache/reports/video-speed-controller/quoid.compatibility.json",
);

let compatibilityReport;
let fixtureHtml;
let generatedUserscript;
let outputSha256;

function sha256(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

async function controllerState(page, videoId) {
  return page.locator(`#${videoId}`).evaluate((video) => {
    const controller = video.vsc?.div;
    const inner = controller?.shadowRoot?.querySelector("#controller");
    const speed = controller?.shadowRoot?.querySelector(".draggable");
    return {
      currentTime: video.currentTime,
      display: inner ? getComputedStyle(inner).display : null,
      playbackRate: video.playbackRate,
      shadowAttached: Boolean(controller?.shadowRoot),
      speedText: speed?.textContent ?? null,
      visibilityOverride: controller?.dataset.vscVisibility ?? "auto",
    };
  });
}

test.describe("Video Speed Controller 0.11.1 converted runtime", () => {
  test.beforeAll(async () => {
    [generatedUserscript, compatibilityReport, fixtureHtml] = await Promise.all(
      [
        fs.readFile(OUTPUT_PATH, "utf8"),
        fs.readFile(REPORT_PATH, "utf8").then(JSON.parse),
        fs.readFile(path.join(__dirname, "video.html"), "utf8"),
      ],
    );

    outputSha256 = sha256(generatedUserscript);
    expect(outputSha256).toMatch(/^[a-f0-9]{64}$/u);
  });

  test.beforeEach(async ({ page }, testInfo) => {
    testInfo.annotations.push(
      {
        type: "real-application",
        description:
          "Pinned official Video Speed Controller 0.11.1 release running from the unchanged generated corpus artifact",
      },
      {
        type: "artifact-provenance",
        description: `Exact generated userscript ${outputSha256}`,
      },
      {
        type: "manager-emulation",
        description:
          "Playwright browser-engine coverage with async Quoid 4.8 GM emulation; not real Quoid or Safari",
      },
      {
        type: "known-blockers",
        description:
          "The complete extension remains blocked by MAIN-world fidelity, service-worker/lifecycle, toolbar action, fallback-origin, non-HTTP match, and runtime API gaps",
      },
    );

    await page.route("https://videospeed.test/**", (route) =>
      route.fulfill({
        status: 200,
        contentType: "text/html; charset=utf-8",
        headers: { "cache-control": "no-store" },
        body: fixtureHtml,
      }),
    );
    await page.addInitScript({
      content: buildManagerEmulatedInitScript(generatedUserscript),
    });
  });

  test("attaches its real controller and handles its default keyboard actions", async ({
    page,
  }) => {
    const pageErrors = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));

    await page.goto(FIXTURE_URL, { waitUntil: "load" });
    const video = page.locator("#initial-video");
    const controller = page.locator(
      '[data-fixture-player="initial-video"] > vsc-controller',
    );

    await expect(controller).toHaveCount(1);
    await expect
      .poll(async () => (await controllerState(page, "initial-video")).display)
      .toBe("block");

    let state = await controllerState(page, "initial-video");
    expect(state).toMatchObject({
      currentTime: 20,
      playbackRate: 1,
      shadowAttached: true,
      speedText: "1.00",
      visibilityOverride: "auto",
    });

    await page.keyboard.press("d");
    await expect
      .poll(() => video.evaluate((element) => element.playbackRate))
      .toBe(1.1);
    await expect
      .poll(
        async () => (await controllerState(page, "initial-video")).speedText,
      )
      .toBe("1.10");

    await page.keyboard.press("x");
    await expect
      .poll(() => video.evaluate((element) => element.currentTime))
      .toBe(30);

    await page.keyboard.press("v");
    await expect
      .poll(async () => (await controllerState(page, "initial-video")).display)
      .toBe("none");
    state = await controllerState(page, "initial-video");
    expect(state.visibilityOverride).toBe("hide");

    await page.keyboard.press("v");
    await expect
      .poll(async () => (await controllerState(page, "initial-video")).display)
      .toBe("block");
    expect(
      (await controllerState(page, "initial-video")).visibilityOverride,
    ).toBe("show");

    expect(pageErrors).toEqual([]);
  });

  test("discovers and controls a video added after initialization", async ({
    page,
  }) => {
    const pageErrors = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));

    await page.goto(FIXTURE_URL, { waitUntil: "load" });
    await expect(page.locator("vsc-controller")).toHaveCount(1);

    await page.evaluate(() => {
      window.createControlledVideo("dynamic-video", { currentTime: 45 });
    });
    const dynamicController = page.locator(
      '[data-fixture-player="dynamic-video"] > vsc-controller',
    );
    await expect(dynamicController).toHaveCount(1);
    await expect
      .poll(async () => (await controllerState(page, "dynamic-video")).display)
      .toBe("block");

    await page.keyboard.press("d");
    await expect
      .poll(() =>
        page.locator("#dynamic-video").evaluate((video) => video.playbackRate),
      )
      .toBe(1.1);
    await expect(page.locator("#initial-video")).toHaveJSProperty(
      "playbackRate",
      1.1,
    );

    expect(pageErrors).toEqual([]);
  });

  test("reports the complete extension honestly as blocked", async () => {
    const requiredUnsupported = compatibilityReport.findings
      .filter(({ required, status }) => required && status === "unsupported")
      .map(({ capability }) => capability)
      .sort();
    expect(compatibilityReport.viability).toBe("blocked");
    expect(requiredUnsupported).toEqual([
      "action",
      "background.serviceWorker",
      "contentScripts.fallbackOrigins",
      "contentScripts.mainWorld",
      "metadata.matches.nonHttp",
      "runtime.lifecycle",
      "runtime.other",
    ]);
  });
});
