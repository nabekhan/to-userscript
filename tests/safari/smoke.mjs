#!/usr/bin/env node

/**
 * Focused, manager-native smoke test for Quoid Userscripts in normal Safari.
 *
 * This intentionally does not use safaridriver or Playwright: those sessions do
 * not prove that the installed Userscripts extension participated. The smoke
 * runner creates one normal-Safari document and observes shared DOM attributes
 * through Safari's JavaScript-from-Apple-Events facility.
 */

import { constants as fsConstants, promises as fs } from "node:fs";
import { createHash, randomBytes } from "node:crypto";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { execFile as execFileCallback } from "node:child_process";
import { promisify } from "node:util";
import { setTimeout as delay } from "node:timers/promises";

const execFile = promisify(execFileCallback);
const require = createRequire(import.meta.url);
const { convertExtension } = require("../../src/convert.js");
const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(SCRIPT_DIR, "../..");
// Manager-native evidence must survive Playwright's normal output cleanup.
const RESULT_DIR = path.join(SCRIPT_DIR, ".cache");
const FIXTURE_EXTENSION_DIR = path.join(SCRIPT_DIR, "fixture-extension");
const DEFAULT_USERSCRIPTS_DIR = path.join(
  os.homedir(),
  "Library/Containers/com.userscripts.macos.Userscripts-Extension/Data/Documents/scripts",
);
const USERSCRIPTS_APP_PLIST =
  "/Applications/Userscripts.app/Contents/Info.plist";
const EXTENSION_ID = "com.userscripts.macos.Userscripts-Extension";
const FIXTURE_PREFIX = "TUS-Safari-Smoke-";
const FIXTURE_MARKER = "TUS_SAFARI_SMOKE_FIXTURE";
const RUN_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{5,79}$/;
const MODES = new Set(["check", "install", "cleanup", "smoke"]);

let caughtSignal = null;
const abortController = new AbortController();
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.once(signal, () => {
    caughtSignal = signal;
    abortController.abort(new Error(`received ${signal}`));
  });
}

function usage() {
  return `Usage:
  node tests/safari/smoke.mjs --check [--scripts-dir PATH]
  node tests/safari/smoke.mjs --smoke [--manual-activation] [--timeout-ms N] [--scripts-dir PATH]
  node tests/safari/smoke.mjs --install --run-id ID [--page-port N] [--xhr-port N] [--scripts-dir PATH]
  node tests/safari/smoke.mjs --cleanup --run-id ID [--scripts-dir PATH]

Modes:
  --check              Read-only prerequisite report; never opens Safari or writes a file.
  --smoke              Run against normal Safari, write JSON results, and always remove the fixture.
  --install            Explicit manual install. It persists until the matching --cleanup command.
  --cleanup            Remove exactly one validated smoke fixture; never uses a glob.

Options:
  --manual-activation  Pause after opening the smoke tab so the Userscripts popup can be opened.
  --timeout-ms N       Per-page observation timeout (default: 15000).
  --page-port N        Fixture page port for --install (default: 18180).
  --xhr-port N         Cross-origin destination port for --install (default: 18181).
  --scripts-dir PATH   Override the observed default Quoid scripts directory.
  --help               Show this help.
`;
}

function parseArgs(argv) {
  const options = {
    mode: null,
    scriptsDir: DEFAULT_USERSCRIPTS_DIR,
    runId: null,
    pagePort: 18180,
    xhrPort: 18181,
    timeoutMs: 15_000,
    manualActivation: false,
  };

  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "--help" || argument === "-h") {
      options.help = true;
      continue;
    }
    if (["--check", "--install", "--cleanup", "--smoke"].includes(argument)) {
      const mode = argument.slice(2);
      if (options.mode && options.mode !== mode) {
        throw new Error(
          `choose exactly one mode; got --${options.mode} and ${argument}`,
        );
      }
      options.mode = mode;
      continue;
    }
    if (argument === "--manual-activation") {
      options.manualActivation = true;
      continue;
    }
    const valueOptions = new Map([
      ["--scripts-dir", "scriptsDir"],
      ["--run-id", "runId"],
      ["--page-port", "pagePort"],
      ["--xhr-port", "xhrPort"],
      ["--timeout-ms", "timeoutMs"],
    ]);
    if (valueOptions.has(argument)) {
      const value = argv[index + 1];
      if (value === undefined) throw new Error(`${argument} requires a value`);
      options[valueOptions.get(argument)] = value;
      index += 1;
      continue;
    }
    throw new Error(`unknown argument: ${argument}`);
  }

  if (options.help) return options;
  if (!MODES.has(options.mode))
    throw new Error("choose one of --check, --smoke, --install, or --cleanup");
  for (const key of ["pagePort", "xhrPort", "timeoutMs"]) {
    const parsed = Number(options[key]);
    const maximum = key === "timeoutMs" ? 120_000 : 65_535;
    const minimum = key === "timeoutMs" ? 1_000 : 1;
    if (!Number.isInteger(parsed) || parsed < minimum || parsed > maximum) {
      throw new Error(
        `${key} must be an integer from ${minimum} through ${maximum}`,
      );
    }
    options[key] = parsed;
  }
  if (["install", "cleanup"].includes(options.mode))
    validateRunId(options.runId);
  options.scriptsDir = path.resolve(options.scriptsDir);
  return options;
}

function validateRunId(runId) {
  if (typeof runId !== "string" || !RUN_ID_PATTERN.test(runId)) {
    throw new Error(
      "run ID must be 6-80 characters using only letters, digits, '_' or '-', and start alphanumeric",
    );
  }
  return runId;
}

function newRunId() {
  const timestamp = new Date()
    .toISOString()
    .replace(/[-:.TZ]/g, "")
    .slice(0, 14);
  return validateRunId(
    `${timestamp}-${process.pid}-${randomBytes(4).toString("hex")}`,
  );
}

function fixtureFilename(runId) {
  validateRunId(runId);
  return `${FIXTURE_PREFIX}${runId}.user.js`;
}

function fixtureIdentity(runId) {
  return `${FIXTURE_MARKER}:${runId}`;
}

function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

async function removeFixtureBuildDirectory(directory) {
  const resolved = path.resolve(directory);
  const temporaryRoot = `${path.resolve(os.tmpdir())}${path.sep}`;
  if (
    !resolved.startsWith(temporaryRoot) ||
    !path.basename(resolved).startsWith("tus-safari-convert-")
  ) {
    throw new Error(
      `refusing to remove unsafe fixture build directory: ${resolved}`,
    );
  }
  await fs.rm(resolved, { recursive: true, force: true });
}

async function buildFixture({ runId, xhrPort }) {
  validateRunId(runId);
  const fixtureName = `${FIXTURE_PREFIX}${runId}`;
  const identity = fixtureIdentity(runId);
  const xhrUrl = `http://127.0.0.1:${xhrPort}/xhr?run=${encodeURIComponent(runId)}`;
  const buildDirectory = await fs.mkdtemp(
    path.join(os.tmpdir(), "tus-safari-convert-"),
  );
  const inputDirectory = path.join(buildDirectory, "extension");
  const outputFile = path.join(buildDirectory, fixtureFilename(runId));

  try {
    await fs.cp(FIXTURE_EXTENSION_DIR, inputDirectory, { recursive: true });
    const manifestPath = path.join(inputDirectory, "manifest.json");
    const manifest = JSON.parse(await fs.readFile(manifestPath, "utf8"));
    manifest.name = fixtureName;
    await fs.writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);

    const probePath = path.join(inputDirectory, "probe.js");
    const probeTemplate = await fs.readFile(probePath, "utf8");
    if (
      !probeTemplate.includes("__TUS_SAFARI_RUN_ID__") ||
      !probeTemplate.includes("__TUS_SAFARI_XHR_URL__")
    ) {
      throw new Error("Safari fixture probe placeholders are missing");
    }
    const probe = probeTemplate
      .replaceAll("__TUS_SAFARI_RUN_ID__", runId)
      .replaceAll("__TUS_SAFARI_XHR_URL__", xhrUrl);
    await fs.writeFile(probePath, probe, "utf8");

    await convertExtension({
      inputDir: inputDirectory,
      outputFile,
      target: "userscript",
    });
    let converted = await fs.readFile(outputFile, "utf8");
    if (!converted.includes("data-to-userscript-ui-state")) {
      throw new Error(
        "current converter output lacks the popup/options ready-state diagnostic",
      );
    }
    if (!/^\/\/\s*@inject-into\s+content\s*$/m.test(converted)) {
      throw new Error(
        "current converter output is not explicitly content-world injected",
      );
    }
    if (
      !converted.includes(
        "allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox allow-downloads",
      ) ||
      converted.includes("allow-same-origin") ||
      !converted.includes('.srcdoc = "<!doctype html>')
    ) {
      throw new Error(
        "current converter output lacks the expected opaque sandboxed srcdoc contract",
      );
    }
    const closeFunctionPattern =
      /function closeOptionsModal\(\)\s*\{\s*return _closeToUserscriptModal\("options"\);\s*\}/;
    if (!closeFunctionPattern.test(converted)) {
      throw new Error(
        "could not locate the converted options close function for smoke instrumentation",
      );
    }
    converted = converted.replace(
      closeFunctionPattern,
      (closeFunction) => `${closeFunction}

const TUS_SAFARI_CLOSE_COMMAND_ATTRIBUTE = "data-tus-safari-close-command";
const TUS_SAFARI_CLOSE_COMMAND_OBSERVER = new MutationObserver((records) => {
  if (!records.some((record) => record.attributeName === TUS_SAFARI_CLOSE_COMMAND_ATTRIBUTE)) return;
  closeOptionsModal();
  document.documentElement.setAttribute("data-tus-safari-close-observed", "true");
});
TUS_SAFARI_CLOSE_COMMAND_OBSERVER.observe(document.documentElement, {
  attributes: true,
  attributeFilter: [TUS_SAFARI_CLOSE_COMMAND_ATTRIBUTE],
});`,
    );
    return `${converted.trimEnd()}\n\n// ${identity}. Converted from tests/safari/fixture-extension by the current source tree.\n`;
  } finally {
    await removeFixtureBuildDirectory(buildDirectory);
  }
}

async function run(command, args = [], options = {}) {
  try {
    const result = await execFile(command, args, {
      timeout: options.timeout ?? 5_000,
      maxBuffer: 1024 * 1024,
      encoding: "utf8",
    });
    return {
      ok: true,
      stdout: result.stdout.trim(),
      stderr: result.stderr.trim(),
      code: 0,
    };
  } catch (error) {
    return {
      ok: false,
      stdout: String(error.stdout || "").trim(),
      stderr: String(error.stderr || error.message || error).trim(),
      code: typeof error.code === "number" ? error.code : null,
    };
  }
}

async function plistValue(key) {
  const result = await run("/usr/libexec/PlistBuddy", [
    "-c",
    `Print :${key}`,
    USERSCRIPTS_APP_PLIST,
  ]);
  return result.ok ? result.stdout : null;
}

async function collectCheck(scriptsDir) {
  const [
    macVersion,
    safariVersion,
    userscriptsVersion,
    userscriptsBuild,
    extension,
    appleEventsSetting,
    safariProcess,
    ignored,
  ] = await Promise.all([
    run("sw_vers", ["-productVersion"]),
    run("/usr/libexec/PlistBuddy", [
      "-c",
      "Print :CFBundleShortVersionString",
      "/Applications/Safari.app/Contents/Info.plist",
    ]),
    plistValue("CFBundleShortVersionString"),
    plistValue("CFBundleVersion"),
    run("pluginkit", ["-m", "-A", "-D", "-i", EXTENSION_ID]),
    run("defaults", [
      "read",
      "com.apple.Safari",
      "AllowJavaScriptFromAppleEvents",
    ]),
    run("pgrep", ["-x", "Safari"]),
    run("git", ["check-ignore", "-v", "tests/safari/.cache/probe.json"]),
  ]);

  let directory = {
    exists: false,
    directory: false,
    writable: false,
    realPath: null,
    error: null,
  };
  try {
    const stat = await fs.stat(scriptsDir);
    directory.exists = true;
    directory.directory = stat.isDirectory();
    directory.realPath = await fs.realpath(scriptsDir);
    try {
      await fs.access(scriptsDir, fsConstants.W_OK);
      directory.writable = true;
    } catch (error) {
      directory.error = error.message;
    }
  } catch (error) {
    directory.error = error.message;
  }

  let appleEventsProbe = {
    status: "skipped",
    reason: "Safari is not currently running; --check does not launch it",
  };
  if (safariProcess.ok) {
    const probe = await run("osascript", [
      "-e",
      'tell application "Safari" to get version',
    ]);
    appleEventsProbe = probe.ok
      ? { status: "pass", safariVersion: probe.stdout }
      : { status: "fail", reason: probe.stderr };
  }

  const checks = {
    platform: {
      status: process.platform === "darwin" ? "pass" : "fail",
      value: process.platform,
    },
    macOS: {
      status: macVersion.ok ? "pass" : "fail",
      version: macVersion.stdout || null,
      error: macVersion.ok ? null : macVersion.stderr,
    },
    safari: {
      status: safariVersion.ok ? "pass" : "fail",
      version: safariVersion.stdout || null,
      error: safariVersion.ok ? null : safariVersion.stderr,
    },
    userscripts: {
      status: userscriptsVersion && userscriptsBuild ? "pass" : "fail",
      version: userscriptsVersion,
      build: userscriptsBuild,
    },
    extensionRegistration: {
      status:
        extension.ok && extension.stdout.includes(EXTENSION_ID)
          ? "pass"
          : "fail",
      identifier: EXTENSION_ID,
      detail: extension.stdout || extension.stderr,
    },
    scriptsDirectory: {
      status: directory.directory && directory.writable ? "pass" : "fail",
      configuredPath: scriptsDir,
      ...directory,
    },
    javaScriptFromAppleEvents: {
      status:
        appleEventsSetting.ok && appleEventsSetting.stdout === "1"
          ? "pass"
          : "fail",
      value: appleEventsSetting.stdout || null,
      remediation:
        "Safari > Settings > Advanced > Show features for web developers; Develop > Allow JavaScript from Apple Events",
    },
    safariRunning: {
      status: safariProcess.ok ? "pass" : "info",
      running: safariProcess.ok,
    },
    appleEvents: appleEventsProbe,
    resultPathIgnored: {
      status: ignored.ok ? "pass" : "fail",
      detail: ignored.stdout || ignored.stderr,
    },
  };
  const hardFailures = [
    "platform",
    "safari",
    "userscripts",
    "extensionRegistration",
    "scriptsDirectory",
    "resultPathIgnored",
  ].filter((key) => checks[key].status !== "pass");
  return {
    schemaVersion: 1,
    mode: "check",
    checkedAt: new Date().toISOString(),
    dryRun: true,
    mutations: [],
    scriptsDirectorySource:
      scriptsDir === DEFAULT_USERSCRIPTS_DIR
        ? "observed-default-on-this-Mac"
        : "--scripts-dir override",
    checks,
    hardFailures,
    status: hardFailures.length === 0 ? "pass" : "fail",
  };
}

async function resolveSafeDestination(scriptsDir, runId) {
  validateRunId(runId);
  const realDirectory = await fs.realpath(scriptsDir);
  const stat = await fs.stat(realDirectory);
  if (!stat.isDirectory())
    throw new Error(`Userscripts path is not a directory: ${scriptsDir}`);
  const filename = fixtureFilename(runId);
  const destination = path.join(realDirectory, filename);
  if (
    path.dirname(destination) !== realDirectory ||
    !path.basename(destination).startsWith(FIXTURE_PREFIX)
  ) {
    throw new Error("refusing unsafe fixture destination");
  }
  return { realDirectory, filename, destination };
}

async function installFixture({ scriptsDir, runId, source }) {
  const target = await resolveSafeDestination(scriptsDir, runId);
  const handle = await fs.open(target.destination, "wx", 0o600);
  let complete = false;
  try {
    await handle.writeFile(source, "utf8");
    await handle.sync();
    complete = true;
  } finally {
    await handle.close();
    if (!complete) await fs.unlink(target.destination).catch(() => {});
  }
  return {
    ...target,
    bytes: Buffer.byteLength(source),
    sha256: sha256(source),
  };
}

async function cleanupFixture({ scriptsDir, runId }) {
  const target = await resolveSafeDestination(scriptsDir, runId);
  let content;
  try {
    content = await fs.readFile(target.destination, "utf8");
  } catch (error) {
    if (error.code === "ENOENT")
      return {
        attempted: true,
        removed: false,
        alreadyAbsent: true,
        path: target.destination,
      };
    throw error;
  }
  const expectedName = new RegExp(
    `^//\\s*@name\\s+${FIXTURE_PREFIX}${runId}\\s*$`,
    "m",
  );
  const expectedMarker = `// ${fixtureIdentity(runId)}.`;
  if (!expectedName.test(content) || !content.includes(expectedMarker)) {
    throw new Error(
      `refusing to remove ${target.destination}: exact fixture identity marker is missing`,
    );
  }
  await fs.unlink(target.destination);
  return {
    attempted: true,
    removed: true,
    alreadyAbsent: false,
    path: target.destination,
    sha256: sha256(content),
  };
}

function htmlPage(kind, runId, body = "") {
  const pageInstance = randomBytes(12).toString("hex");
  const earlyScript =
    kind === "early"
      ? '<script>document.documentElement.setAttribute("data-page-early", "true"); document.documentElement.setAttribute("data-page-early-time", String(performance.now()));</script>'
      : "";
  return `<!doctype html>
<html lang="en" data-page-kind="${kind}" data-page-run="${runId}" data-page-instance="${pageInstance}">
<head><meta charset="utf-8"><title>TUS Safari smoke: ${kind}</title>${earlyScript}</head>
<body><h1>TUS Safari smoke: ${kind}</h1><div id="tus-safari-css-target" class="tus-safari-css-target">manifest CSS probe</div>${body}</body>
</html>`;
}

function sendHtml(response, body, extraHeaders = {}) {
  response.writeHead(200, {
    "Content-Type": "text/html; charset=utf-8",
    "Cache-Control": "no-store, max-age=0",
    ...extraHeaders,
  });
  response.end(body);
}

async function listen(server, port = 0) {
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (!address || typeof address === "string")
    throw new Error("could not determine localhost server port");
  return address.port;
}

async function startServers(runId) {
  const pageServer = http.createServer((request, response) => {
    const url = new URL(request.url || "/", "http://127.0.0.1");
    if (url.searchParams.get("run") !== runId) {
      response.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      response.end("unknown smoke run");
      return;
    }
    if (url.pathname === "/normal") {
      sendHtml(response, htmlPage("normal", runId));
      return;
    }
    if (url.pathname === "/strict-csp") {
      sendHtml(response, htmlPage("strict-csp", runId), {
        "Content-Security-Policy":
          "default-src 'self'; script-src 'none'; style-src 'none'; img-src 'none'; connect-src 'none'; frame-src 'self'",
      });
      return;
    }
    if (url.pathname === "/iframe") {
      sendHtml(
        response,
        htmlPage(
          "iframe",
          runId,
          `<iframe id="smoke-frame" title="smoke child" src="/frame-child?run=${encodeURIComponent(runId)}"></iframe>`,
        ),
      );
      return;
    }
    if (url.pathname === "/frame-child") {
      sendHtml(response, htmlPage("frame-child", runId));
      return;
    }
    if (url.pathname === "/early") {
      sendHtml(response, htmlPage("early", runId));
      return;
    }
    response.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    response.end("not found");
  });

  const xhrServer = http.createServer((request, response) => {
    const url = new URL(request.url || "/", "http://127.0.0.1");
    if (url.pathname !== "/xhr" || url.searchParams.get("run") !== runId) {
      response.writeHead(404, {
        "Content-Type": "application/json; charset=utf-8",
      });
      response.end(JSON.stringify({ ok: false }));
      return;
    }
    // Deliberately no Access-Control-Allow-Origin: success must come through
    // GM.xmlHttpRequest, not a page fetch accidentally allowed by CORS.
    response.writeHead(200, {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store, max-age=0",
    });
    response.end(
      JSON.stringify({ ok: true, runId, corsHeaderIntentionallyOmitted: true }),
    );
  });

  const pagePort = await listen(pageServer);
  let xhrPort;
  try {
    xhrPort = await listen(xhrServer);
  } catch (error) {
    await closeServer(pageServer);
    throw error;
  }
  return { pageServer, xhrServer, pagePort, xhrPort };
}

async function closeServer(server) {
  if (!server || !server.listening) return;
  await new Promise((resolve) => server.close(() => resolve()));
}

function appleScriptString(value) {
  return `"${String(value).replaceAll("\\", "\\\\").replaceAll('"', '\\"').replaceAll("\r", "\\r").replaceAll("\n", "\\n")}"`;
}

async function runAppleScript(source, timeout = 10_000) {
  const result = await run("osascript", ["-e", source], { timeout });
  if (!result.ok)
    throw new Error(
      `Safari Apple Events failed: ${result.stderr || result.stdout}`,
    );
  return result.stdout;
}

async function createSafariDocument(url, documentToken) {
  validateDocumentToken(documentToken);
  const output = await runAppleScript(`tell application "Safari"
  activate
  make new document with properties {URL:${appleScriptString(url)}}
  return "created"
end tell`);
  if (output !== "created")
    throw new Error(`Safari did not confirm document creation: ${output}`);
  return documentToken;
}

function validateDocumentToken(documentToken) {
  if (!/^run=[A-Za-z0-9][A-Za-z0-9_-]{5,79}$/.test(String(documentToken)))
    throw new Error("unsafe Safari document URL token");
}

function documentLookup(documentToken, statements) {
  validateDocumentToken(documentToken);
  return `tell application "Safari"
  repeat with smokeDocument in documents
    set smokeURL to ""
    try
      set smokeURL to URL of smokeDocument
    end try
    if smokeURL contains ${appleScriptString(documentToken)} then
${statements}
    end if
  end repeat
  error "smoke document no longer exists"
end tell`;
}

async function navigateSafariDocument(documentToken, url) {
  await runAppleScript(
    documentLookup(
      documentToken,
      `        set URL of smokeDocument to ${appleScriptString(url)}
        return "ok"`,
    ),
  );
}

async function evaluateSafariDocument(documentToken, javaScript) {
  return runAppleScript(
    documentLookup(
      documentToken,
      `        set probeResult to do JavaScript ${appleScriptString(javaScript)} in smokeDocument
        return probeResult as string`,
    ),
  );
}

async function closeSafariDocument(documentToken) {
  if (!documentToken) return { attempted: false, closed: false };
  validateDocumentToken(documentToken);
  const source = `tell application "Safari"
  repeat with smokeDocument in documents
    set smokeURL to ""
    try
      set smokeURL to URL of smokeDocument
    end try
    if smokeURL contains ${appleScriptString(documentToken)} then
      close smokeDocument
      return "closed"
    end if
  end repeat
  return "already absent"
end tell`;
  const result = await run("osascript", ["-e", source], { timeout: 10_000 });
  return {
    attempted: true,
    closed: result.ok && result.stdout === "closed",
    detail: result.stdout || result.stderr,
  };
}

const PAGE_PROBE = `(() => {
  const read = (root, name) => root ? root.getAttribute(name) : null;
  const root = document.documentElement;
  let childRoot = null;
  let childAccessError = null;
  const frame = document.getElementById("smoke-frame");
  if (frame) {
    try { childRoot = frame.contentDocument && frame.contentDocument.documentElement; }
    catch (error) { childAccessError = String(error); }
  }
  const collect = (element) => {
    if (!element) return null;
    const ownerDocument = element.ownerDocument;
    const cssTarget = ownerDocument.getElementById("tus-safari-css-target");
    const computed = cssTarget ? ownerDocument.defaultView.getComputedStyle(cssTarget) : null;
    return {
      runId: read(element, "data-tus-safari-run-id"),
      started: read(element, "data-tus-safari-started"),
      startCount: Number(read(element, "data-tus-safari-start-count") || "0"),
      done: read(element, "data-tus-safari-done"),
      error: read(element, "data-tus-safari-error"),
      readyStateAtStart: read(element, "data-tus-safari-ready-state"),
      pageEarlyObservedAtStart: read(element, "data-tus-safari-page-early-observed"),
      storageOk: read(element, "data-tus-safari-storage-ok"),
      storageError: read(element, "data-tus-safari-storage-error"),
      xhrOk: read(element, "data-tus-safari-xhr-ok"),
      xhrStatus: read(element, "data-tus-safari-xhr-status"),
      xhrError: read(element, "data-tus-safari-xhr-error"),
      manifestName: read(element, "data-tus-safari-manifest-name"),
      cssMarker: computed ? computed.getPropertyValue("--tus-safari-manifest-css").trim() : null,
      cssColor: computed ? computed.color : null,
    };
  };
  return JSON.stringify({
    url: location.href,
    pageKind: read(root, "data-page-kind"),
    pageRun: read(root, "data-page-run"),
    pageEarly: read(root, "data-page-early"),
    top: collect(root),
    child: collect(childRoot),
    childAccessError,
  });
})()`;

async function pollPage(
  documentId,
  expectedKind,
  timeoutMs,
  expectChild = false,
) {
  const deadline = Date.now() + timeoutMs;
  let lastObservation = null;
  let lastError = null;
  while (Date.now() < deadline) {
    if (abortController.signal.aborted) throw abortController.signal.reason;
    try {
      const raw = await evaluateSafariDocument(documentId, PAGE_PROBE);
      lastObservation = JSON.parse(raw);
      const rightPage = lastObservation.pageKind === expectedKind;
      const topFinished =
        lastObservation.top?.done === "true" ||
        Boolean(lastObservation.top?.error);
      const childFinished =
        !expectChild ||
        lastObservation.child?.done === "true" ||
        Boolean(lastObservation.child?.error);
      if (rightPage && topFinished && childFinished)
        return { timedOut: false, observation: lastObservation, lastError };
    } catch (error) {
      lastError = error.message;
    }
    await delay(250, undefined, { signal: abortController.signal });
  }
  return { timedOut: true, observation: lastObservation, lastError };
}

const MODAL_PROBE = `(() => {
  const root = document.documentElement;
  const read = name => root.getAttribute(name);
  const host = document.querySelector("[data-to-userscript-ui]");
  return JSON.stringify({
    url: location.href,
    timeOrigin: performance.timeOrigin,
    pageRun: read("data-page-run"),
    pageInstance: read("data-page-instance"),
    hostCount: document.querySelectorAll("[data-to-userscript-ui]").length,
    open: host ? "true" : "false",
    uiState: host ? host.getAttribute("data-to-userscript-ui-state") : null,
    optionsLoaded: read("data-tus-safari-options-loaded"),
    optionsOrigin: read("data-tus-safari-options-origin"),
    optionsManifestName: read("data-tus-safari-options-manifest-name"),
    closeObserved: read("data-tus-safari-close-observed"),
  });
})()`;

async function readModalState(documentId) {
  return JSON.parse(await evaluateSafariDocument(documentId, MODAL_PROBE));
}

async function exerciseModal(
  documentId,
  timeoutMs,
  expectedState,
  fixtureName,
) {
  const before = await readModalState(documentId);
  const trigger = { automaticFromConvertedContentScript: true };
  const deadline = Date.now() + Math.min(timeoutMs, 10_000);
  let opened = null;
  let probeError = null;
  while (Date.now() < deadline) {
    if (abortController.signal.aborted) throw abortController.signal.reason;
    try {
      opened = await readModalState(documentId);
      if (
        opened.open === "true" &&
        opened.hostCount === 1 &&
        opened.uiState === expectedState
      )
        break;
    } catch (error) {
      probeError = error.message;
    }
    await delay(100, undefined, { signal: abortController.signal });
  }

  const closeCommandRaw = await evaluateSafariDocument(
    documentId,
    `(() => { document.documentElement.setAttribute("data-tus-safari-close-command", crypto.randomUUID()); return JSON.stringify({ mutationIssued: true }); })()`,
  );
  trigger.closeCommand = JSON.parse(closeCommandRaw);
  let after = null;
  const closeDeadline = Date.now() + 3_000;
  while (Date.now() < closeDeadline) {
    try {
      after = await readModalState(documentId);
      if (after.hostCount === 0) break;
    } catch (error) {
      probeError = error.message;
    }
    await delay(100, undefined, { signal: abortController.signal });
  }

  const failures = [];
  if (!opened || opened.open !== "true" || opened.hostCount !== 1)
    failures.push("sandboxed modal host did not open");
  if (!trigger.closeCommand.mutationIssued)
    failures.push("close command mutation was not issued");
  if (opened?.uiState !== expectedState)
    failures.push(
      `modal state was ${opened?.uiState || "unset"}; expected ${expectedState}`,
    );
  if (expectedState === "ready") {
    if (opened?.optionsLoaded !== "true")
      failures.push("converted options document did not report that it loaded");
    if (opened?.optionsOrigin !== "null")
      failures.push(
        `options iframe origin was ${opened?.optionsOrigin}; expected opaque origin null`,
      );
    if (opened?.optionsManifestName !== fixtureName)
      failures.push(
        `options iframe manifest name mismatch: ${opened?.optionsManifestName}`,
      );
  }
  if (expectedState === "blocked" && opened?.optionsLoaded === "true")
    failures.push(
      "strict-CSP modal reported blocked after its options document ran",
    );
  if (!after || after.hostCount !== 0)
    failures.push("modal did not close cleanly");
  if (after?.closeObserved !== "true")
    failures.push("generated close-path test hook did not observe the command");
  if (
    after &&
    (after.url !== before.url ||
      after.pageRun !== before.pageRun ||
      after.pageInstance !== before.pageInstance)
  ) {
    failures.push("closing the modal navigated or reloaded the fixture page");
  }
  return {
    status: failures.length === 0 ? "pass" : "fail",
    failures,
    trigger,
    before,
    opened,
    after,
    lastAppleEventsError: probeError,
  };
}

function assessObservation(
  observation,
  { runId, fixtureName, expectChild = false, timingOnly = false },
) {
  const failures = [];
  if (!observation)
    return { status: "fail", failures: ["no page observation"] };
  const assessContext = (value, label) => {
    if (!value) {
      failures.push(`${label} fixture did not run`);
      return;
    }
    if (value.runId !== runId) failures.push(`${label} run ID mismatch`);
    if (value.started !== "true" || value.done !== "true")
      failures.push(`${label} did not complete`);
    if (value.error) failures.push(`${label} error: ${value.error}`);
    if (value.storageOk !== "true")
      failures.push(
        `${label} storage probe failed: ${value.storageError || "no detail"}`,
      );
    if (value.xhrOk !== "true" || value.xhrStatus !== "200") {
      failures.push(
        `${label} cross-origin GM.xmlHttpRequest failed: ${value.xhrError || `status ${value.xhrStatus}`}`,
      );
    }
    if (value.manifestName !== fixtureName)
      failures.push(
        `${label} converted manifest name mismatch: ${value.manifestName}`,
      );
    if (value.startCount !== 1)
      failures.push(
        `${label} observable startup count was ${value.startCount}`,
      );
  };
  assessContext(observation.top, "top");
  if (expectChild) assessContext(observation.child, "child frame");
  const notes = [];
  if (timingOnly && observation.top) {
    notes.push(
      observation.top.pageEarlyObservedAtStart === "true"
        ? "Quoid ran after the inline page marker; true pre-page document-start timing is not available in this observation."
        : "Quoid ran before the inline page marker in this observation; this is not a timing guarantee.",
    );
  }
  return { status: failures.length === 0 ? "pass" : "fail", failures, notes };
}

async function promptForActivation(runId) {
  if (!process.stdin.isTTY)
    throw new Error("--manual-activation requires an interactive terminal");
  process.stderr.write(
    `\nManual activation requested for ${FIXTURE_PREFIX}${runId}:\n`,
  );
  process.stderr.write(
    "1. In the newly opened normal Safari tab, open the Userscripts toolbar popup.\n",
  );
  process.stderr.write(
    "2. Let the popup fully load; verify the uniquely named fixture is enabled.\n",
  );
  process.stderr.write(
    "3. Grant Userscripts access to 127.0.0.1 (both localhost ports), or All Websites.\n",
  );
  process.stderr.write("4. Return here and press Enter.\n> ");
  await new Promise((resolve, reject) => {
    const onAbort = () => reject(abortController.signal.reason);
    abortController.signal.addEventListener("abort", onAbort, { once: true });
    process.stdin.once("data", () => {
      abortController.signal.removeEventListener("abort", onAbort);
      resolve();
    });
    process.stdin.resume();
  });
}

async function ensureResultsAreIgnored() {
  const relativeProbe = path.relative(
    REPO_ROOT,
    path.join(RESULT_DIR, "probe.json"),
  );
  const result = await run("git", ["check-ignore", "-q", relativeProbe]);
  if (!result.ok)
    throw new Error(
      `refusing to write results because ${relativeProbe} is not ignored by git`,
    );
}

async function writeResult(result) {
  await ensureResultsAreIgnored();
  await fs.mkdir(RESULT_DIR, { recursive: true });
  const destination = path.join(RESULT_DIR, `${result.runId}.json`);
  const temporary = `${destination}.tmp-${process.pid}`;
  await fs.writeFile(temporary, `${JSON.stringify(result, null, 2)}\n`, {
    encoding: "utf8",
    mode: 0o600,
  });
  await fs.rename(temporary, destination);
  return destination;
}

async function smoke(options) {
  const runId = newRunId();
  const startedAt = new Date().toISOString();
  const result = {
    schemaVersion: 1,
    mode: "smoke",
    runId,
    status: "running",
    startedAt,
    finishedAt: null,
    observationPath: "normal-safari-apple-events",
    automationBoundary: {
      safariDriverUsed: false,
      playwrightUsed: false,
      note: "Playwright WebKit is not Safari; this run targets the installed extension in normal Safari.",
    },
    check: null,
    fixture: null,
    servers: null,
    safariDocument: null,
    tests: [],
    cleanup: { fixture: null, safariDocument: null, serversClosed: false },
    errors: [],
    activation: options.manualActivation
      ? "manual-popup-refresh-requested"
      : "automatic-first-attempt-no-popup-automation",
  };

  let servers = null;
  let installed = null;
  let safariDocumentToken = null;
  let resultPath = null;
  try {
    const check = await collectCheck(options.scriptsDir);
    result.check = check;
    if (check.status !== "pass")
      throw new Error(`preflight failed: ${check.hardFailures.join(", ")}`);
    if (check.checks.javaScriptFromAppleEvents.status !== "pass") {
      throw new Error(
        "Safari's Allow JavaScript from Apple Events setting is disabled",
      );
    }
    if (check.checks.appleEvents.status !== "pass") {
      throw new Error(
        `normal Safari Apple Events are unavailable: ${check.checks.appleEvents.reason || "unknown reason"}`,
      );
    }

    servers = await startServers(runId);
    result.servers = {
      bindAddress: "127.0.0.1",
      pagePort: servers.pagePort,
      xhrPort: servers.xhrPort,
      xhrCorsHeader: "intentionally omitted",
    };
    const source = await buildFixture({ runId, xhrPort: servers.xhrPort });
    const metadataGrants = Array.from(
      source.matchAll(/^\/\/\s*@grant\s+(.+)$/gm),
      (match) => match[1].trim(),
    );
    if (!metadataGrants.includes("GM.addStyle")) {
      throw new Error(
        "fixture declares manifest content CSS but generated metadata lacks GM.addStyle",
      );
    }
    installed = await installFixture({
      scriptsDir: options.scriptsDir,
      runId,
      source,
    });
    result.fixture = {
      name: `${FIXTURE_PREFIX}${runId}`,
      filename: installed.filename,
      installedPath: installed.destination,
      bytes: installed.bytes,
      sha256: installed.sha256,
      injectInto: "content",
      runAt: "document-start",
      declaresManifestContentCss: true,
      metadataGrants,
      generatedByCurrentConverter: true,
      fixtureExtension: path.relative(REPO_ROOT, FIXTURE_EXTENSION_DIR),
      instrumentation:
        "close-only MutationObserver calling the generated closeOptionsModal path",
    };

    const firstUrl = `http://127.0.0.1:${servers.pagePort}/normal?run=${encodeURIComponent(runId)}&case=0&tusModal=1`;
    safariDocumentToken = `run=${runId}`;
    await createSafariDocument(firstUrl, safariDocumentToken);
    result.safariDocument = {
      locator: "unique URL query token",
      token: safariDocumentToken,
      createdByHarness: true,
    };
    if (options.manualActivation) {
      await promptForActivation(runId);
      await navigateSafariDocument(
        safariDocumentToken,
        `${firstUrl}&afterPopup=1`,
      );
    }

    const cases = [
      {
        name: "normal-content-world-storage-xhr-and-options-modal",
        pathname: "/normal",
        kind: "normal",
        modal: true,
        modalExpectedState: "ready",
        cssMode: "require-applied",
      },
      {
        name: "strict-csp-content-world-and-blocked-options-diagnostic",
        pathname: "/strict-csp",
        kind: "strict-csp",
        modal: true,
        modalExpectedState: "blocked",
        cssMode: "record-strict-csp",
      },
      {
        name: "matching-iframe",
        pathname: "/iframe",
        kind: "iframe",
        expectChild: true,
        cssMode: "require-top-and-child-applied",
      },
      {
        name: "document-start-timing-observation",
        pathname: "/early",
        kind: "early",
        timingOnly: true,
      },
    ];

    for (let index = 0; index < cases.length; index += 1) {
      const testCase = cases[index];
      const url = `http://127.0.0.1:${servers.pagePort}${testCase.pathname}?run=${encodeURIComponent(runId)}&case=${index}${testCase.modal ? "&tusModal=1" : ""}`;
      if (index > 0 || options.manualActivation)
        await navigateSafariDocument(safariDocumentToken, url);
      const caseStarted = Date.now();
      const polled = await pollPage(
        safariDocumentToken,
        testCase.kind,
        options.timeoutMs,
        Boolean(testCase.expectChild),
      );
      const assessment = assessObservation(polled.observation, {
        runId,
        fixtureName: `${FIXTURE_PREFIX}${runId}`,
        expectChild: Boolean(testCase.expectChild),
        timingOnly: Boolean(testCase.timingOnly),
      });
      const css = testCase.cssMode
        ? {
            mode: testCase.cssMode,
            marker: polled.observation?.top?.cssMarker || "",
            color: polled.observation?.top?.cssColor || null,
            applied:
              polled.observation?.top?.cssMarker === "applied" &&
              polled.observation?.top?.cssColor === "rgb(12, 34, 56)",
            child:
              testCase.cssMode === "require-top-and-child-applied"
                ? {
                    marker: polled.observation?.child?.cssMarker || "",
                    color: polled.observation?.child?.cssColor || null,
                    applied:
                      polled.observation?.child?.cssMarker === "applied" &&
                      polled.observation?.child?.cssColor === "rgb(12, 34, 56)",
                  }
                : null,
          }
        : null;
      if (testCase.cssMode === "require-applied" && !css.applied) {
        assessment.failures.push(
          "manifest content-script CSS did not apply on the normal page",
        );
        assessment.status = "fail";
      }
      if (testCase.cssMode === "record-strict-csp") {
        assessment.notes.push(
          css.applied
            ? "Manifest content-script CSS applied despite the strict page style CSP in this observation."
            : "Manifest content-script CSS was blocked by the strict page style CSP in this observation.",
        );
      }
      if (
        testCase.cssMode === "require-top-and-child-applied" &&
        (!css.applied || !css.child.applied)
      ) {
        assessment.failures.push(
          "manifest content-script CSS did not apply in both the matching top page and child frame",
        );
        assessment.status = "fail";
      }
      const modal =
        testCase.modal && !polled.timedOut
          ? await exerciseModal(
              safariDocumentToken,
              options.timeoutMs,
              testCase.modalExpectedState,
              `${FIXTURE_PREFIX}${runId}`,
            )
          : null;
      if (modal?.status === "fail")
        assessment.failures.push(
          ...modal.failures.map((failure) => `options modal: ${failure}`),
        );
      if (modal?.status === "fail") assessment.status = "fail";
      const testResult = {
        name: testCase.name,
        url,
        status: polled.timedOut ? "fail" : assessment.status,
        durationMs: Date.now() - caseStarted,
        timedOut: polled.timedOut,
        failures: [...assessment.failures],
        notes: assessment.notes,
        lastAppleEventsError: polled.lastError,
        observed: polled.observation,
        css,
        modal,
      };
      if (polled.timedOut)
        testResult.failures.unshift(
          "timed out waiting for the fixture to finish",
        );
      result.tests.push(testResult);

      if (index === 0 && polled.timedOut && !polled.observation?.top?.started) {
        result.status = "needs-activation";
        result.errors.push(
          "Fixture was copied but did not inject. Open the Userscripts toolbar popup once, enable the unique fixture, grant 127.0.0.1 access, then rerun with --manual-activation.",
        );
        break;
      }
    }
    if (result.status === "running") {
      result.status = result.tests.every((test) => test.status === "pass")
        ? "pass"
        : "fail";
    }
  } catch (error) {
    if (result.status === "running")
      result.status = caughtSignal ? "interrupted" : "fail";
    result.errors.push(error instanceof Error ? error.message : String(error));
  } finally {
    result.cleanup.safariDocument = await closeSafariDocument(
      safariDocumentToken,
    ).catch((error) => ({
      attempted: Boolean(safariDocumentToken),
      closed: false,
      error: error.message,
    }));
    if (installed) {
      result.cleanup.fixture = await cleanupFixture({
        scriptsDir: options.scriptsDir,
        runId,
      }).catch((error) => ({
        attempted: true,
        removed: false,
        error: error.message,
      }));
    } else {
      result.cleanup.fixture = { attempted: false, removed: false };
    }
    await Promise.all([
      closeServer(servers?.pageServer),
      closeServer(servers?.xhrServer),
    ]).catch((error) => {
      result.errors.push(`server cleanup failed: ${error.message}`);
    });
    result.cleanup.serversClosed = true;
    if (
      result.cleanup.fixture.attempted &&
      !result.cleanup.fixture.removed &&
      !result.cleanup.fixture.alreadyAbsent
    ) {
      result.status = "fail";
      result.errors.push(
        "fixture cleanup did not complete; use the printed exact --cleanup command",
      );
    }
    result.finishedAt = new Date().toISOString();
    resultPath = await writeResult(result).catch((error) => {
      result.errors.push(`result write failed: ${error.message}`);
      return null;
    });
  }

  process.stdout.write(
    `${JSON.stringify({ ...result, resultPath }, null, 2)}\n`,
  );
  return result.status === "pass"
    ? 0
    : result.status === "needs-activation"
      ? 3
      : caughtSignal === "SIGINT"
        ? 130
        : caughtSignal === "SIGTERM"
          ? 143
          : 1;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    process.stdout.write(usage());
    return 0;
  }

  if (options.mode === "check") {
    const report = await collectCheck(options.scriptsDir);
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    return report.status === "pass" ? 0 : 1;
  }

  if (options.mode === "install") {
    const source = await buildFixture({
      runId: options.runId,
      xhrPort: options.xhrPort,
    });
    const installed = await installFixture({
      scriptsDir: options.scriptsDir,
      runId: options.runId,
      source,
    });
    process.stdout.write(
      `${JSON.stringify(
        {
          status: "installed",
          runId: options.runId,
          path: installed.destination,
          bytes: installed.bytes,
          sha256: installed.sha256,
          pageUrl: `http://127.0.0.1:${options.pagePort}/normal?run=${encodeURIComponent(options.runId)}`,
          warning:
            "This explicit manual install persists. Remove it with the exact cleanup command below.",
          cleanupCommand: `node tests/safari/smoke.mjs --cleanup --run-id ${options.runId}`,
        },
        null,
        2,
      )}\n`,
    );
    return 0;
  }

  if (options.mode === "cleanup") {
    const cleanup = await cleanupFixture({
      scriptsDir: options.scriptsDir,
      runId: options.runId,
    });
    process.stdout.write(
      `${JSON.stringify({ status: "clean", runId: options.runId, ...cleanup }, null, 2)}\n`,
    );
    return 0;
  }

  return smoke(options);
}

try {
  process.exitCode = await main();
} catch (error) {
  process.stderr.write(
    `${error instanceof Error ? error.stack || error.message : String(error)}\n`,
  );
  process.exitCode =
    caughtSignal === "SIGINT" ? 130 : caughtSignal === "SIGTERM" ? 143 : 1;
}
