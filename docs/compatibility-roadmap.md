# Compatibility overhaul roadmap

This fork is turning `to-userscript` into a tested converter with two front
ends:

- the existing Node.js CLI; and
- a static web application that processes extension files entirely in the
  browser and downloads the result without uploading extension contents.

The objective is not to claim that every WebExtension capability can exist in
a userscript. The converter must classify every capability it encounters as:

- **native-equivalent**: observable behavior matches the extension API;
- **emulated**: useful behavior is provided within the userscript's scope;
- **degraded**: behavior is intentionally narrower and the difference is
  reported;
- **unsupported**: conversion reports an actionable incompatibility instead of
  installing a silent no-op.

## Scope and test environment

Development and browser testing are local to one macOS machine. The maintained
runtime matrix is:

- Playwright Chromium;
- Playwright Firefox;
- Playwright WebKit;
- focused checks in normal Safari through a guarded Apple Events harness;
- focused manager-native acceptance that WebDriver cannot reproduce.

The userscript-manager contract is
[quoid/Userscripts](https://github.com/quoid/userscripts), because its narrower
Safari-focused API surface exposes portability assumptions early. It is the
only userscript-manager target. When an extension needs more than Quoid can
provide, the converter must emit a tested Quoid fallback or report the feature
as partial or unsupported.

Playwright WebKit is useful engine coverage, but it is not branded Safari and
does not validate Quoid Userscripts injection.

## Milestones

### 1. Reproducible and safe baseline

- Repair the package lock and establish Node 20.19 as the supported floor.
- Add unit and local three-engine Playwright suites with retained diagnostics.
- Remove the host-page Trusted Types override.
- Authenticate and isolate popup/options messaging.
- Sandbox embedded extension pages.
- Enforce extension-root containment and bounded archive extraction.

Gate: a clean install succeeds, the focused security regressions pass, and no
known host page can invoke a generated userscript's privileged bridge.

### 2. Correct conversion semantics

- Implement WebExtension match patterns, exclusions, include/exclude globs,
  frame flags, and per-registration script/CSS execution.
- Preserve the complete manifest for `runtime.getManifest()` while deriving a
  normalized conversion model separately.
- Preserve file order and script boundaries without unsafe concatenation.
- Resolve and rewrite recursive HTML, CSS, font, image, media, module, query,
  fragment, and `srcset` resources.
- Start background listeners deterministically and report the unavoidable
  page-lifetime background limitation.

Gate: synthetic MV2 and MV3 fixtures produce the same observable trace as the
original extension for every supported behavior.

### 3. Capability-driven API layer

- Generate only the GM grants actually required. Quoid 4.8 does not implement
  `@connect`, so do not imply an allowlist that does not exist.
- Correct storage, runtime messaging, fetch, tab-opening, and permission
  contracts.
- Implement both extension-wide and local/sync `StorageArea.onChanged`
  listener operations inside the generated runtime, while reporting that
  page-lifetime-only event propagation as partial.
- Add a portable subset only where its observable behavior is honest; expose
  deterministic unsupported methods for browser-only action/pageAction,
  scripting, downloads, cookies, commands, alarms, and navigation behavior.
- Report impossible capabilities such as native messaging, declarative network
  request interception, true cross-tab enumeration, and a persistent service
  worker.
- Maintain one tested userscript-manager profile: Quoid Userscripts.

Gate: every advertised API has contract tests for the Quoid target in
Chromium, Firefox, and WebKit; every non-equivalent API is visible in the
generated compatibility report.

### 4. Safari and client-only web application

- Transpile generated code to the declared Safari/WebKit floor.
- Supply narrowly scoped platform fallbacks such as
  `requestIdleCallback` only when the complete native callback/cancellation
  pair is absent, and report the fallback's approximate timing.
- Preserve native `Document` identity for DOM receiver checks and report that
  `document.defaultView` consequently reaches the native manager window rather
  than the synthetic extension global.
- Extract a platform-neutral conversion core with byte/file adapters.
- Build a keyboard-accessible drop/select interface for directories, ZIP, XPI,
  and CRX inputs.
- Show manifest details, warnings, capabilities, output size, and a source
  preview before downloading the `.user.js` file.
- Keep local inputs in browser memory; add a test that fails on unexpected
  upload requests.

Direct store URLs are best-effort because third-party CORS policies may prevent
a static page from downloading an archive. Local files remain the reliable,
fully offline path.

Gate: the same golden fixtures produce equivalent output through the CLI and
web UI in all three local Playwright engines. The visible UI acceptance path
must also capture the actual `.user.js` and report downloads and execute that
exact userscript, rather than testing a separately generated artifact.

### 5. Real-application acceptance

The current pinned static corpus contains:

1. a simple MV3 fixture;
2. Web Search Navigator 0.5.2;
3. Reddit Enhancement Suite 5.24.10;
4. uBlock Origin 1.73.0;
5. uBlacklist 10.0.2;
6. Video Speed Controller 0.11.1;
7. Return YouTube Dislike 4.0.4;
8. Dark Reader 4.9.129; and
9. JSON Formatter 2.2.0.

Every entry currently converts and passes a generated-code syntax check. The
simple fixture is assessed as degraded, while all eight real extensions are
blocked by required capabilities. This corpus exercises archive preparation,
conversion, analyzer scale, and output syntax; it is not browser-runtime or
manager-native proof.

The current opt-in runtime layer loads the unchanged generated Web Search
Navigator, JSON Formatter, uBlacklist, Video Speed Controller, and Return
YouTube Dislike artifacts in Chromium, Firefox, and WebKit under the narrow
Quoid emulator. The three newer suites pass 12/12, 9/9, and 6/6 respectively.
It also runs negative Dark Reader/uBlock Origin smokes so blocked artifacts
cannot be mistaken for working browser-level extensions. These tests cover
only stated foreground/degradation behavior; every complete real-extension
report remains blocked.

A separate browser-app acceptance suite passes 21/21 locally: it selects the
pinned JSON Formatter, uBlacklist, and Video Speed Controller archives through
the visible UI, captures both downloads, and runs each exact downloaded
userscript in Chromium, Firefox, and WebKit. The deployed GitHub Pages URL must
be revalidated with that same suite after the final push.

Return YouTube Dislike also defines the packaged-resource loss policy. Its
official Chrome ZIP declares `menu-fixer.js` and `ryd.script.js` but contains
neither. Safe, exact missing `web_accessible_resources` entries are omitted
with deterministic partial evidence and warnings; unsafe paths, non-file
targets, and required scripts/pages continue to fail conversion.

A fuller RES runtime gate remains open: its supported subset would need a
pinned local Reddit fixture, initialization without uncaught errors, settings
persistence, exclusion behavior, and explicit checks for every intentionally
unavailable module. The static report remains `blocked` until those missing
browser capabilities have honest substitutes or RES-specific source changes.

## Validation ladder

Use the smallest relevant check first, then widen based on risk:

1. focused unit test;
2. complete unit suite;
3. focused Playwright fixture in Chromium;
4. the same fixture in Firefox and WebKit;
5. CLI/web golden parity;
6. visible-UI download-to-exact-runtime acceptance where the web converter
   changed;
7. affected real-application smoke test;
8. focused manager-native acceptance in Quoid Userscripts when browser
   integration changed.

Tests assert public outcomes, event order, storage/network contracts, and
security boundaries. Full generated files are golden-tested only for small
fixtures; large applications use syntax checks, semantic markers, runtime
behavior, and compatibility reports.
