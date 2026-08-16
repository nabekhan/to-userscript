const { test, expect } = require("@playwright/test");
const fs = require("node:fs/promises");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { convertExtension } = require("../../src/convert");
const {
  buildManagerEmulatedInitScript,
} = require("../fixtures/e2e/quoid48ManagerEmulator");

const FIXTURE_STATE_ATTRIBUTE = "data-to-userscript-fixture-state";
const FIXTURE_OPEN_OPTIONS_EVENT = "to-userscript-fixture-open-options";

async function readFixtureState(page) {
  return page.evaluate((attribute) => {
    try {
      return JSON.parse(
        document.documentElement.getAttribute(attribute) || "{}",
      );
    } catch {
      return {};
    }
  }, FIXTURE_STATE_ATTRIBUTE);
}

async function waitForFixtureState(page, key) {
  await page.waitForFunction(
    ({ attribute, stateKey }) => {
      try {
        const state = JSON.parse(
          document.documentElement.getAttribute(attribute) || "{}",
        );
        return Boolean(state[stateKey]);
      } catch {
        return false;
      }
    },
    { attribute: FIXTURE_STATE_ATTRIBUTE, stateKey: key },
  );
}

async function openFixtureOptions(page) {
  await page.evaluate((eventName) => {
    document.dispatchEvent(new Event(eventName));
  }, FIXTURE_OPEN_OPTIONS_EVENT);
}

// This suite emulates the relevant Quoid 4.8 GM surface in Playwright's page
// world. It is browser-engine coverage, not real Quoid or real Safari coverage.
test.describe("manager emulation (not real Safari/Quoid)", () => {
  let baseUrl;
  let generatedUserscript;
  let server;
  let temporaryRoot;

  test.beforeAll(async () => {
    temporaryRoot = await fs.mkdtemp(
      path.join(os.tmpdir(), "to-userscript-playwright-"),
    );
    const outputFile = path.join(temporaryRoot, "behavioral-fixture.user.js");
    await convertExtension({
      inputDir: path.join(__dirname, "../fixtures/e2e/extension"),
      outputFile,
      target: "userscript",
    });
    generatedUserscript = await fs.readFile(outputFile, "utf8");

    server = http.createServer((request, response) => {
      const requestUrl = new URL(request.url, "http://127.0.0.1");
      if (requestUrl.pathname === "/bridge-probe") {
        response.statusCode = 200;
        response.setHeader("Content-Type", "text/plain; charset=utf-8");
        response.setHeader("Cache-Control", "no-store");
        response.end("real-fetch-response");
        return;
      }
      const strictCsp = requestUrl.pathname === "/csp";
      response.statusCode = 200;
      response.setHeader("Content-Type", "text/html; charset=utf-8");
      response.setHeader("Cache-Control", "no-store");
      if (strictCsp) {
        response.setHeader(
          "Content-Security-Policy",
          "default-src 'none'; script-src 'none'; style-src 'none'; img-src 'none'; connect-src 'none'; base-uri 'none'; frame-ancestors 'none'",
        );
      }

      response.end(`<!doctype html>
<html>
  <head>
    <meta charset="utf-8">
    <title>Behavioral fixture</title>
    ${
      strictCsp
        ? ""
        : `<script>
      const fixtureStateAttribute = ${JSON.stringify(FIXTURE_STATE_ATTRIBUTE)};
      const readFixtureState = () => {
        try {
          return JSON.parse(
            document.documentElement.getAttribute(fixtureStateAttribute) || "{}"
          );
        } catch {
          return {};
        }
      };
      const writeFixtureState = (state) => {
        document.documentElement.setAttribute(
          fixtureStateAttribute,
          JSON.stringify(state)
        );
      };
      const headState = readFixtureState();
      headState.events = headState.events || [];
      headState.events.push("page-head:" + document.readyState);
      headState.domContentLoadedCount = 0;
      writeFixtureState(headState);
      document.addEventListener("DOMContentLoaded", (event) => {
        const state = readFixtureState();
        state.domContentLoadedCount += 1;
        state.domContentLoadedTrusted = event.isTrusted;
        state.events.push(
          "domcontentloaded:" + event.isTrusted + ":" + document.readyState
        );
        writeFixtureState(state);
      });
    <\/script>`
    }
  </head>
  <body>
    <div class="fixture-css-target">fixture</div>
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
    if (server) {
      await new Promise((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      });
    }
    if (temporaryRoot) {
      await fs.rm(temporaryRoot, { recursive: true, force: true });
    }
  });

  test.beforeEach(async ({ page }, testInfo) => {
    testInfo.annotations.push({
      type: "manager-emulation",
      description:
        "Async Quoid 4.8 GM emulation in Playwright; not real Quoid or Safari",
    });
    if (process.env.DEBUG_MANAGER_EMULATION) {
      page.on("pageerror", (error) =>
        console.error(`[manager-emulation pageerror] ${error.stack}`),
      );
      page.on("console", (message) =>
        console.error(
          `[manager-emulation console:${message.type()}] ${message.text()}`,
        ),
      );
    }
    await page.addInitScript({
      content: buildManagerEmulatedInitScript(generatedUserscript),
    });
  });

  test("runs matching registrations and skips a non-matching URL", async ({
    page,
  }) => {
    await page.goto(`${baseUrl}/match`, { waitUntil: "load" });
    if (process.env.DEBUG_MANAGER_EMULATION) {
      await page.waitForTimeout(250);
      console.error("[manager-emulation state]", await readFixtureState(page));
    }
    await waitForFixtureState(page, "idleDone");

    await expect
      .poll(async () => (await readFixtureState(page)).startCount)
      .toBe(1);
    const matchedState = await readFixtureState(page);
    expect(matchedState.isolatedGlobalRoundTrip).toBe(true);
    expect(matchedState.nativeDocumentDefaultView).toBe(true);
    expect(matchedState.documentNodeBrandCheck).toBe(true);
    expect(matchedState.documentReceiverCheck).toBe(true);
    expect(
      await page.evaluate(() =>
        Object.prototype.hasOwnProperty.call(
          window,
          "__fixtureIsolationSentinel",
        ),
      ),
    ).toBe(false);
    expect(
      await page.evaluate(() => window.__QUOID_4_8_MANAGER_EMULATION__),
    ).toMatchObject({ emulated: true, realSafari: false, version: "4.8" });

    await page.goto(`${baseUrl}/outside`, { waitUntil: "load" });
    const outsideState = await readFixtureState(page);
    expect(outsideState.startCount).toBeUndefined();
    expect(
      outsideState.events.some((event) => String(event).startsWith("content-")),
    ).toBe(false);
  });

  test("observes natural start/end/idle timing without re-firing DOMContentLoaded", async ({
    page,
  }) => {
    await page.goto(`${baseUrl}/match`, { waitUntil: "load" });
    await waitForFixtureState(page, "idleDone");

    const state = await readFixtureState(page);
    const indexOfPrefix = (prefix) =>
      state.events.findIndex((event) => String(event).startsWith(prefix));

    expect(indexOfPrefix("content-start:loading")).toBeGreaterThanOrEqual(0);
    expect(indexOfPrefix("page-head:loading")).toBeGreaterThan(
      indexOfPrefix("content-start:"),
    );
    expect(indexOfPrefix("domcontentloaded:true:")).toBeGreaterThan(
      indexOfPrefix("page-head:"),
    );
    expect(indexOfPrefix("content-end:")).toBeGreaterThan(
      indexOfPrefix("content-start:"),
    );
    expect(indexOfPrefix("content-idle:")).toBeGreaterThan(
      indexOfPrefix("content-end:"),
    );
    expect(indexOfPrefix("content-idle:")).toBeGreaterThan(
      indexOfPrefix("domcontentloaded:true:"),
    );
    expect(state.domContentLoadedCount).toBe(1);
    expect(state.domContentLoadedTrusted).toBe(true);
  });

  test("injects the matching registration's CSS", async ({ page }) => {
    await page.goto(`${baseUrl}/match`, { waitUntil: "load" });
    await waitForFixtureState(page, "idleDone");

    const style = await page
      .locator(".fixture-css-target")
      .evaluate((element) => {
        const computed = getComputedStyle(element);
        return {
          color: computed.color,
          marker: computed.getPropertyValue("--fixture-css-injected").trim(),
        };
      });

    expect(style).toEqual({ color: "rgb(12, 34, 56)", marker: "yes" });
  });

  test("persists async GM storage and preserves defaults/change events", async ({
    page,
  }) => {
    await page.goto(`${baseUrl}/storage`, { waitUntil: "load" });
    await waitForFixtureState(page, "storageDone");
    const first = (await readFixtureState(page)).storageDone;

    expect(first.before).toEqual({ counter: 10, missing: "fallback" });
    expect(first.after).toEqual({ counter: 11, persisted: "yes" });
    expect(first.events).toHaveLength(1);
    expect(first.events[0]).toMatchObject({
      areaName: "local",
      changes: {
        counter: { newValue: 11 },
        persisted: { newValue: "yes" },
      },
    });

    await page.reload({ waitUntil: "load" });
    await waitForFixtureState(page, "storageDone");
    const second = (await readFixtureState(page)).storageDone;

    expect(second.before).toEqual({ counter: 11, missing: "fallback" });
    expect(second.after).toEqual({ counter: 12, persisted: "yes" });
    expect(second.events).toHaveLength(1);
    expect(second.events[0]).toMatchObject({
      areaName: "local",
      changes: { counter: { oldValue: 11, newValue: 12 } },
    });
  });

  test("keeps the opaque options bridge private from a hostile parent listener", async ({
    page,
  }) => {
    await page.goto(`${baseUrl}/match`, { waitUntil: "load" });
    await waitForFixtureState(page, "idleDone");
    const identity = await page.evaluate(() => {
      window.__fixtureObservedPrivilegedMessages = [];
      window.addEventListener("message", (event) => {
        const message = event.data;
        let serialized = "";
        try {
          serialized = JSON.stringify(message);
        } catch {}
        if (
          !message ||
          (message.__toUserscriptAbstraction !== true &&
            message.__toUserscriptEventBus !== true &&
            message.__toUserscriptBridgeInit !== true &&
            !Object.prototype.hasOwnProperty.call(message, "channelToken") &&
            !serialized.includes("bridgeProbe") &&
            !serialized.includes("real-fetch-argument") &&
            !serialized.includes("real-fetch-header"))
        ) {
          return;
        }
        window.__fixtureObservedPrivilegedMessages.push({
          type: message.type,
          requestId: message.requestId,
          method: message.method,
          args: message.args,
          channelToken: message.channelToken,
        });

        // This is the attack against the legacy window.postMessage bridge:
        // reflect its now-observed request ID/token and race the real parent.
        if (
          message.__toUserscriptAbstraction === true &&
          message.type === "request"
        ) {
          let result;
          const transfer = [];
          if (message.method === "_storageGet") {
            result = { bridgeProbe: "forged-storage" };
          } else if (message.method === "_fetch") {
            const body = new TextEncoder().encode(
              "forged-fetch-response",
            ).buffer;
            result = {
              __toUserscriptFetchResponse: true,
              status: 200,
              statusText: "OK",
              url: "https://hostile.invalid/forged",
              redirected: false,
              headers: [["content-type", "text/plain"]],
              body,
            };
            transfer.push(body);
          }
          event.source.postMessage(
            {
              __toUserscriptAbstraction: true,
              type: "response",
              channelToken: message.channelToken,
              requestId: message.requestId,
              success: true,
              result,
            },
            "*",
            transfer,
          );
        }
      });
      window.__fixturePageIdentity = crypto.randomUUID();
      return window.__fixturePageIdentity;
    });
    await openFixtureOptions(page);

    await page.waitForFunction(() => window.__fixtureOptionsMessage);
    expect(await page.evaluate(() => window.__fixtureOptionsMessage)).toEqual({
      __fixtureOptionsLoaded: true,
      hasChromeRuntime: true,
      manifestName: "Behavioral fixture extension",
      origin: "null",
      storageValue: "real-storage",
      fetchValue: "real-fetch-response",
    });
    expect(
      await page.evaluate(() => window.__fixtureObservedPrivilegedMessages),
    ).toEqual([]);
    expect(
      await page.evaluate(() => ({
        identity: window.__fixturePageIdentity,
        modalHosts: document.querySelectorAll("[data-to-userscript-ui]").length,
        modalState: document
          .querySelector("[data-to-userscript-ui]")
          ?.getAttribute("data-to-userscript-ui-state"),
      })),
    ).toEqual({
      identity,
      modalHosts: 1,
      modalState: "ready",
    });
    expect((await readFixtureState(page)).startCount).toBe(1);

    const optionsFrame = page
      .frames()
      .find((frame) => frame !== page.mainFrame());
    expect(optionsFrame).toBeTruthy();
    await optionsFrame.evaluate(() => {
      _getToUserscriptIframeBridge().postMessage({
        __toUserscriptUi: true,
        channelToken: TO_USERSCRIPT_CHANNEL_TOKEN,
        action: "close",
      });
    });
    await page.waitForFunction(
      () => document.querySelector("[data-to-userscript-ui]") === null,
    );
    expect(
      await page.evaluate(() => ({
        identity: window.__fixturePageIdentity,
      })),
    ).toEqual({ identity });
    expect((await readFixtureState(page)).startCount).toBe(1);
  });

  test("executes through manager injection on a strict-CSP page", async ({
    page,
  }) => {
    await page.goto(`${baseUrl}/csp`, { waitUntil: "load" });
    await waitForFixtureState(page, "idleDone");

    const state = {
      ...(await readFixtureState(page)),
      marker: await page.evaluate(() => window.__QUOID_4_8_MANAGER_EMULATION__),
    };

    expect(state.marker).toMatchObject({ emulated: true, realSafari: false });
    expect(state.startCount).toBe(1);
    expect(state.events.some((event) => event.startsWith("content-end:"))).toBe(
      true,
    );
    expect(
      state.events.some((event) => event.startsWith("content-idle:")),
    ).toBe(true);
  });

  test("reports when strict page CSP blocks an embedded extension page", async ({
    page,
  }) => {
    await page.goto(`${baseUrl}/csp`, { waitUntil: "load" });
    await waitForFixtureState(page, "idleDone");
    await openFixtureOptions(page);
    await page.waitForFunction(() =>
      document
        .querySelector("[data-to-userscript-ui]")
        ?.hasAttribute("data-to-userscript-ui-state"),
    );

    expect({
      ...(await page.evaluate(() => ({
        state: document
          .querySelector("[data-to-userscript-ui]")
          ?.getAttribute("data-to-userscript-ui-state"),
        optionsLoaded: Boolean(window.__fixtureOptionsMessage),
      }))),
      contentStillRan: (await readFixtureState(page)).idleDone,
    }).toEqual({
      state: "blocked",
      optionsLoaded: false,
      contentStillRan: true,
    });
  });
});
