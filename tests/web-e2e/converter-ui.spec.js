const { test, expect } = require("@playwright/test");
const { zipSync, strToU8 } = require("fflate");

function extensionArchive() {
  return Buffer.from(
    zipSync({
      "sample/manifest.json": strToU8(
        JSON.stringify({
          manifest_version: 3,
          name: "Local UI fixture",
          version: "1.0.0",
          description: "A browser-only conversion fixture",
          host_permissions: [
            "https://*.reddit.com/*",
            "https://*.redd.it/*",
            "https://accounts.google.com/signin/oauth",
          ],
          content_scripts: [
            {
              matches: ["https://example.com/*"],
              js: ["content.js"],
              run_at: "document_idle",
            },
          ],
        }),
      ),
      "sample/content.js": strToU8(
        "chrome.storage.local.set({ convertedInBrowser: true });",
      ),
    }),
  );
}

async function expectReportToFitViewport(page) {
  const geometry = await page.locator("#results-panel").evaluate((panel) => {
    const documentElement = document.documentElement;
    const heading = panel.querySelector(".results-heading");
    const list = panel.querySelector("#diagnostics-list");
    const listRect = list.getBoundingClientRect();
    return {
      documentFits: documentElement.scrollWidth <= documentElement.clientWidth,
      headingFits: heading.scrollWidth <= heading.clientWidth,
      listFits: list.scrollWidth <= list.clientWidth,
      panelFits: panel.scrollWidth <= panel.clientWidth,
      rowsFit: [...list.children].every((row) => {
        const rowRect = row.getBoundingClientRect();
        return (
          rowRect.left >= listRect.left - 0.5 &&
          rowRect.right <= listRect.right + 0.5
        );
      }),
    };
  });
  expect(geometry).toEqual({
    documentFits: true,
    headingFits: true,
    listFits: true,
    panelFits: true,
    rowsFit: true,
  });
}

test("converts locally, shows diagnostics, and exports both artifacts", async ({
  page,
}) => {
  const externalRequests = [];
  page.on("request", (request) => {
    if (!request.url().startsWith("http://127.0.0.1:4173")) {
      externalRequests.push(request.url());
    }
  });

  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "Turn an extension into a userscript." }),
  ).toBeVisible();
  await expect(page.locator("body")).toHaveCSS("margin", "0px");
  await expect(page.getByText("Your files stay local")).toBeVisible();
  await expect(page.getByLabel("Conversion target")).toContainText(
    "Userscripts for Safari",
  );

  await page.locator("#archive-input").setInputFiles({
    name: "fixture.zip",
    mimeType: "application/zip",
    buffer: extensionArchive(),
  });

  await expect(page.locator("#results-panel")).toBeVisible();
  await expect(page.locator("#viability-badge")).toHaveText("Needs review");
  await expect(page.locator("#extension-name")).toHaveText("Local UI fixture");
  await expect(
    page.getByText("sourceExecution", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("2 required items", { exact: true }),
  ).toBeVisible();

  await expectReportToFitViewport(page);
  await page.setViewportSize({ width: 320, height: 800 });
  await expectReportToFitViewport(page);

  const reportDownload = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download report" }).click();
  const report = await reportDownload;
  expect(report.suggestedFilename()).toBe(
    "Local-UI-fixture.compatibility.json",
  );
  const reportStream = await report.createReadStream();
  const chunks = [];
  for await (const chunk of reportStream) chunks.push(chunk);
  const reportJson = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  expect(reportJson.target).toBe("quoid");
  expect(reportJson.compatibility.viability).toBe("degraded");
  expect(
    reportJson.compatibility.findings.find(
      ({ capability }) => capability === "sourceExecution",
    ),
  ).toMatchObject({ status: "partial", required: true });

  const scriptDownload = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download userscript" }).click();
  const script = await scriptDownload;
  expect(script.suggestedFilename()).toBe("Local-UI-fixture.user.js");
  const scriptStream = await script.createReadStream();
  const scriptChunks = [];
  for await (const chunk of scriptStream) scriptChunks.push(chunk);
  const userscript = Buffer.concat(scriptChunks).toString("utf8");
  expect(userscript).toContain("// ==UserScript==");
  expect(userscript).toContain(
    "chrome.storage.local.set({ convertedInBrowser: true });",
  );

  expect(externalRequests).toEqual([]);
});
