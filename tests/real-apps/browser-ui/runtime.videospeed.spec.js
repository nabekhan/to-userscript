const { test, expect } = require("@playwright/test");
const fs = require("node:fs/promises");
const path = require("node:path");
const {
  buildManagerEmulatedInitScript,
} = require("../../fixtures/e2e/quoid48ManagerEmulator");
const {
  readBrowserUiArtifact,
} = require("../../fixtures/e2e/browserUiConversionPipeline");

const FIXTURE_URL = "https://videospeed.test/runtime";
let artifact;
let fixtureHtml;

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

test.describe("Video Speed Controller downloaded from the browser converter", () => {
  test.beforeAll(async () => {
    [artifact, fixtureHtml] = await Promise.all([
      readBrowserUiArtifact("video-speed-controller"),
      fs.readFile(path.resolve(__dirname, "../videospeed/video.html"), "utf8"),
    ]);
  });

  test.beforeEach(async ({ page }, testInfo) => {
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
    await page.route("https://videospeed.test/**", (route) =>
      route.fulfill({
        status: 200,
        contentType: "text/html; charset=utf-8",
        headers: { "cache-control": "no-store" },
        body: fixtureHtml,
      }),
    );
    await page.addInitScript({
      content: buildManagerEmulatedInitScript(artifact.userscript),
    });
  });

  test("attaches its controller and handles the default keyboard actions", async ({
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

    expect(await controllerState(page, "initial-video")).toMatchObject({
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
    expect(
      (await controllerState(page, "initial-video")).visibilityOverride,
    ).toBe("hide");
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
});
