const { test, expect } = require("@playwright/test");
const {
  convertPinnedArchiveThroughBrowserUi,
} = require("../../fixtures/e2e/browserUiConversionPipeline");

const webUrl =
  process.env.TO_USERSCRIPT_WEB_URL?.trim() || "http://127.0.0.1:4174/";

const cases = [
  {
    appId: "json-formatter",
    name: "JSON Formatter",
    version: "2.2.0",
    sourceSha256:
      "54bf1e1aa6491a8c98f2f4c936227086917e1a23579e191299bbc926fdf09cd1",
    minimumOutputBytes: 500_000,
    marker: "JSON_FORMATTER_OPTIONS",
    blockers: ["contentScripts.fallbackOrigins", "unlimitedStorage"],
  },
  {
    appId: "ublacklist",
    name: "uBlacklist",
    version: "10.0.2",
    sourceSha256:
      "7c55400589d5298cce75fbecc626196467727a59466d97fd9e690f80d58af1f4",
    minimumOutputBytes: 10_000_000,
    marker: "data-ub-result",
    blockers: [
      "alarms",
      "background.serviceWorker",
      "declarativeNetRequest",
      "identity",
      "scripting",
      "unlimitedStorage",
    ],
  },
  {
    appId: "video-speed-controller",
    name: "Video Speed Controller",
    version: "0.11.1",
    sourceSha256:
      "511e977c0399afe8f14b724c7fcf4e673e2d648f895bc01a911b25ad84c4f18c",
    minimumOutputBytes: 400_000,
    marker: "vsc-controller",
    blockers: [
      "action",
      "background.serviceWorker",
      "contentScripts.fallbackOrigins",
      "contentScripts.mainWorld",
      "metadata.matches.nonHttp",
      "runtime.lifecycle",
      "runtime.other",
    ],
  },
];

test.describe.configure({ mode: "serial" });

for (const appCase of cases) {
  test(`downloads pinned ${appCase.name} artifacts from the actual browser converter`, async ({
    page,
  }, testInfo) => {
    const externalRequests = [];
    const converterOrigin = new URL(webUrl).origin;
    page.on("request", (request) => {
      const requestUrl = new URL(request.url());
      if (!["blob:", "data:"].includes(requestUrl.protocol)) {
        if (requestUrl.origin !== converterOrigin) {
          externalRequests.push(request.url());
        }
      }
    });

    const result = await convertPinnedArchiveThroughBrowserUi({
      page,
      appId: appCase.appId,
      webUrl,
      offline: process.env.TO_USERSCRIPT_CORPUS_OFFLINE === "1",
    });

    expect(result.receipt.source.sha256).toBe(appCase.sourceSha256);
    expect(result.report.target).toBe("quoid");
    expect(result.report.extension).toMatchObject({
      name: appCase.name,
      version: appCase.version,
    });
    expect(result.report.compatibility.viability).toBe("blocked");
    expect(result.receipt.report.blockers).toEqual(appCase.blockers);
    expect(result.receipt.downloads.userscript.bytes).toBeGreaterThan(
      appCase.minimumOutputBytes,
    );
    expect(result.userscript).toContain("// ==UserScript==");
    expect(result.userscript).toContain(appCase.marker);
    expect(externalRequests).toEqual([]);

    await testInfo.attach("browser-ui-conversion-receipt", {
      body: Buffer.from(`${JSON.stringify(result.receipt, null, 2)}\n`),
      contentType: "application/json",
    });
  });
}
