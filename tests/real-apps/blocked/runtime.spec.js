const { test, expect } = require("@playwright/test");
const crypto = require("node:crypto");
const fs = require("node:fs/promises");
const http = require("node:http");
const path = require("node:path");
const {
  buildManagerEmulatedInitScript,
} = require("../../fixtures/e2e/quoid48ManagerEmulator");

const REPOSITORY_ROOT = path.join(__dirname, "../../..");
const CORPUS_OUTPUT_ROOT = path.join(
  REPOSITORY_ROOT,
  "tests/corpus/.cache/output",
);
const CORPUS_REPORT_ROOT = path.join(
  REPOSITORY_ROOT,
  "tests/corpus/.cache/reports",
);
const APP_CASES = [
  {
    id: "dark-reader",
    name: "Dark Reader",
    requiredBlockers: ["action", "alarms", "scripting"],
  },
  {
    id: "ublock-origin",
    name: "uBlock Origin",
    requiredBlockers: ["background.persistent", "webRequest"],
  },
];

function sha256(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

async function readVerifiedCorpusApp(appCase) {
  const [userscript, reportText] = await Promise.all([
    fs.readFile(
      path.join(CORPUS_OUTPUT_ROOT, appCase.id, "quoid.user.js"),
      "utf8",
    ),
    fs.readFile(
      path.join(CORPUS_REPORT_ROOT, appCase.id, "quoid.compatibility.json"),
      "utf8",
    ),
  ]).catch((error) => {
    throw new Error(
      `Pinned ${appCase.name} corpus output is unavailable. Prepare it with ` +
        "`node tests/corpus/run-corpus.js --app dark-reader,ublock-origin` " +
        `(or add --offline for an existing cache). ${error.message}`,
    );
  });

  const report = JSON.parse(reportText);
  const actualOutputSha256 = sha256(userscript);
  expect(report.viability).toBe("blocked");
  expect(userscript).toContain(
    `const TO_USERSCRIPT_COMPATIBILITY_REPORT = Object.freeze(${JSON.stringify(
      report,
    )});`,
  );

  const blockers = report.findings
    .filter((finding) => finding.required && finding.status === "unsupported")
    .map((finding) => finding.capability);
  expect(blockers).toEqual(expect.arrayContaining(appCase.requiredBlockers));

  const markerMatch = userscript.match(
    /const TO_USERSCRIPT_STARTUP_MARKER = "([^"]+)"/,
  );
  expect(markerMatch, `${appCase.name} startup marker`).not.toBeNull();

  return {
    blockers,
    outputSha256: actualOutputSha256,
    startupMarker: markerMatch[1],
    userscript,
  };
}

test.describe("blocked real applications under manager emulation", () => {
  let baseUrl;
  let server;
  const adLikeRequestHits = new Map();

  test.beforeAll(async () => {
    if (process.env.TO_USERSCRIPT_REAL_APPS !== "1") {
      throw new Error(
        "This is an opt-in, cache-backed suite. Set TO_USERSCRIPT_REAL_APPS=1 " +
          "after preparing the pinned corpus.",
      );
    }

    server = http.createServer((request, response) => {
      const requestUrl = new URL(request.url, "http://127.0.0.1");
      if (requestUrl.pathname === "/ads.js") {
        const runId = requestUrl.searchParams.get("run") || "missing";
        adLikeRequestHits.set(runId, (adLikeRequestHits.get(runId) || 0) + 1);
        response.statusCode = 200;
        response.setHeader("Content-Type", "text/javascript; charset=utf-8");
        response.setHeader("Cache-Control", "no-store");
        response.end("window.__adLikeScriptExecuted = true;");
        return;
      }

      const runId = requestUrl.searchParams.get("run") || "missing";
      response.statusCode = 200;
      response.setHeader("Content-Type", "text/html; charset=utf-8");
      response.setHeader("Cache-Control", "no-store");
      response.end(`<!doctype html>
<html style="color-scheme: light">
  <head>
    <meta charset="utf-8">
    <title>Blocked real-app probe</title>
    <style id="probe-baseline">
      html, body { background: rgb(250, 250, 250); color: rgb(20, 20, 20); }
    </style>
    <script src="/ads.js?advertisement=1&run=${encodeURIComponent(runId)}"></script>
  </head>
  <body>
    <main id="probe-target">The page remains controlled by its own styles.</main>
  </body>
</html>`);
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

  for (const appCase of APP_CASES) {
    test(`${appCase.name} reports blocked conversion without claiming core behavior`, async ({
      page,
    }, testInfo) => {
      testInfo.annotations.push({
        type: "scope",
        description:
          "Pinned third-party output under Quoid API emulation; not a real manager or extension-functionality test",
      });

      const corpusApp = await readVerifiedCorpusApp(appCase);
      const diagnostics = [];
      page.on("console", (message) => {
        if (message.type() !== "warning" && message.type() !== "error") return;
        diagnostics.push({
          type: message.type(),
          text: message.text().slice(0, 8_000),
        });
      });
      page.on("pageerror", (error) => {
        diagnostics.push({
          type: "pageerror",
          text: `${error.name}: ${error.message}`.slice(0, 8_000),
        });
      });

      await page.addInitScript({
        content: buildManagerEmulatedInitScript(corpusApp.userscript),
      });
      const runId = `${testInfo.project.name}-${appCase.id}-${Date.now()}`;
      await page.goto(`${baseUrl}/probe?run=${encodeURIComponent(runId)}`, {
        waitUntil: "load",
      });
      await page.waitForTimeout(2_000);

      const runtime = await page.evaluate((startupMarker) => {
        const rootStyle = getComputedStyle(document.documentElement);
        const bodyStyle = getComputedStyle(document.body);
        return {
          adLikeScriptExecuted: window.__adLikeScriptExecuted === true,
          bodyBackground: bodyStyle.backgroundColor,
          bodyColor: bodyStyle.color,
          darkReaderArtifacts: document.querySelectorAll(
            "style.darkreader, style[data-darkreader], [data-darkreader-mode], meta[name='darkreader-lock']",
          ).length,
          rootColorScheme: rootStyle.colorScheme,
          startup: document[startupMarker]
            ? { ...document[startupMarker] }
            : null,
        };
      }, corpusApp.startupMarker);

      const blockedWarning = diagnostics.some(
        (entry) =>
          entry.type === "warning" &&
          entry.text.includes(
            `Conversion compatibility: blocked for Userscripts (quoid) baseline`,
          ),
      );
      const notSupportedDiagnostics = diagnostics.filter(
        (entry) =>
          entry.text.includes("NotSupportedError") ||
          entry.text.includes("not supported by userscript conversion"),
      );

      expect(blockedWarning).toBe(true);
      expect(runtime.startup?.attempt).toBe(1);
      expect(["complete", "failed"]).toContain(runtime.startup?.state);

      if (appCase.id === "dark-reader") {
        expect(runtime.bodyBackground).toBe("rgb(250, 250, 250)");
        expect(runtime.bodyColor).toBe("rgb(20, 20, 20)");
        expect(runtime.rootColorScheme).toBe("light");
        expect(runtime.darkReaderArtifacts).toBe(0);
      }

      if (appCase.id === "ublock-origin") {
        expect(adLikeRequestHits.get(runId)).toBe(1);
        expect(runtime.adLikeScriptExecuted).toBe(true);
      }

      const observation = {
        app: appCase.name,
        blockers: corpusApp.blockers,
        diagnosticCount: diagnostics.length,
        engine: testInfo.project.name,
        manager: "Quoid 4.8 API emulation (not real Quoid)",
        notSupportedDiagnosticCount: notSupportedDiagnostics.length,
        outputSha256: corpusApp.outputSha256,
        runtime,
      };
      console.log(`[real-app degradation] ${JSON.stringify(observation)}`);

      await testInfo.attach(`${appCase.id}-degradation-observation.json`, {
        body: Buffer.from(
          JSON.stringify(
            {
              ...observation,
              diagnostics,
            },
            null,
            2,
          ),
        ),
        contentType: "application/json",
      });
    });
  }
});
