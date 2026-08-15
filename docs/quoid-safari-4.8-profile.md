# Quoid Userscripts 4.8 / Safari compatibility contract

Status labels used below:

- **SUPPORTED** — part of the tested target contract.
- **DEGRADED** — useful behavior exists, but it is not equivalent to the
  corresponding WebExtension behavior.
- **BLOCKER** — no safe Quoid 4.8 userscript equivalent exists; conversion must
  report it rather than emit a silent no-op.
- **WORKAROUND** — generated code must compensate for a known implementation
  limitation.

Normative words such as **MUST**, **SHOULD**, and **MUST NOT** describe converter
acceptance requirements.

## Version and environment assumptions

- [x] Normative manager target:
      [quoid/Userscripts v4.8.6](https://github.com/quoid/userscripts/releases/tag/v4.8.6),
      tag commit `06900223459036d2a238d93ab1af4d9f26cadbc7`, released 2026-01-10.
- [x] Audit date: **2026-08-15**.
- [x] Normative source documentation:
      [v4.8.6 README](https://github.com/quoid/userscripts/tree/v4.8.6#readme).
- [x] The latest prerelease at audit time was
      [`v5.0.0-beta.23+20260727`](https://github.com/quoid/userscripts/releases/tag/v5.0.0-beta.23%2B20260727).
      It is not the compatibility floor. Its GM API implementation is materially
      the same, although its injector adds an async wrapper.
- [x] Quoid documents macOS 12+ and Safari 14.1+ for the 4.x application. The
      [v5 development manifest](https://github.com/quoid/userscripts/blob/v5.0.0-beta.23/public/ext/safari-16.4/manifest.json)
      raises its Safari floor to 16.4. Generated output MUST be accepted by
      shipping 4.8.6 rather than relying on the v5 wrapper.
- [x] Local reference machine at audit time:
  - macOS 26.6.1;
  - Safari 26.6 (`21624.4.5.11.5`);
  - `/Applications/Userscripts.app` 4.8.6, build 136;
  - extension identifier `com.userscripts.macos.Userscripts-Extension`, enabled;
  - Xcode 26.6 and Node.js 22 available.

Re-audit this contract when changing the target tag, especially after a stable
5.x release.

## Metadata contract

A generated JavaScript userscript MUST contain a correctly formatted
`// ==UserScript==` block, a nonempty `@name`, and at least one `@match` or
`@include`. See the
[native parser and injection model](https://github.com/quoid/userscripts/blob/v4.8.6/xcode/Ext-Safari/Functions.swift)
and the
[editor's recognized metadata set](https://github.com/quoid/userscripts/blob/v4.8.6/src/ext/shared/utils.js).

| Directive        | Status    | Quoid 4.8.6 contract                                                                                                                                       |
| ---------------- | --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@name`          | SUPPORTED | Required. It becomes the display name, sanitized filename, and installation identity. Two JavaScript files cannot share a name.                            |
| `@description`   | SUPPORTED | Informational; the first value is displayed.                                                                                                               |
| `@author`        | SUPPORTED | Accepted informational metadata; no execution effect.                                                                                                      |
| `@icon`          | DEGRADED  | Not rendered by Quoid. The first value is exposed in `GM.info.script.icon`.                                                                                |
| `@match`         | SUPPORTED | Repeatable WebExtension-style patterns. Quoid documents HTTP and HTTPS only.                                                                               |
| `@exclude-match` | SUPPORTED | Repeatable exclusion match patterns. Exclusions win.                                                                                                       |
| `@include`       | SUPPORTED | Repeatable glob or `/regular expression/`; matching is case-insensitive in the 4.8.6 implementation.                                                       |
| `@exclude`       | SUPPORTED | Repeatable glob or `/regular expression/`; exclusions win.                                                                                                 |
| `@inject-into`   | SUPPORTED | `auto` (default), `content`, or `page`; see the world-selection contract below.                                                                            |
| `@run-at`        | DEGRADED  | `document-start`, `document-end` (default), or `document-idle`. Timing is best-effort, not true early injection.                                           |
| `@weight`        | DEGRADED  | Integer 1–999; higher is intended to run earlier. Do not rely on cross-script order. Emit one self-contained bundle.                                       |
| `@require`       | DEGRADED  | Remote URLs only, same file type as the script, fetched and cached when saved. No local files, integrity validation, or automatic refresh. Do not emit it. |
| `@version`       | SUPPORTED | Required for Quoid updates. Use dotted nonnegative integers only.                                                                                          |
| `@updateURL`     | DEGRADED  | Works only with `@version`; use a clean pathname ending `.meta.js`. Update handling is incomplete.                                                         |
| `@downloadURL`   | DEGRADED  | Optional with `@version` + `@updateURL`; use a clean pathname ending `.user.js`.                                                                           |
| `@noframes`      | SUPPORTED | Valueless directive; prevents injection into nested frames.                                                                                                |
| `@grant`         | SUPPORTED | Repeat once per recognized API. Unrecognized grants are filtered out. `none` results in no privileged APIs.                                                |

The converter MUST NOT treat these as Quoid capabilities:

- `@namespace` — ignored for identity and hardcoded as an empty string in
  `GM.info.script.namespace`;
- `@connect` — no Quoid allowlist or execution effect;
- `@resource` — no resource delivery API;
- `@license`, `@homepageURL`, `@supportURL`, and similar informational keys —
  the permissive parser may retain them, but the editor marks them unsupported
  and the runtime assigns no behavior;
- undocumented Quoid-specific `@run-at context-menu` and `@run-at request`
  paths — not portable and outside this target contract.

### Metadata acceptance checklist

- [ ] Output contains one nonempty `@name` unique to the converted artifact.
- [ ] Output contains at least one normalized `@match` or `@include`.
- [ ] Manifest exclusions remain registration-specific runtime filters. Do not
      aggregate them into global `@exclude-match` metadata.
- [ ] `all_frames: false` produces `@noframes`; an explicit true value omits it.
- [ ] Every emitted `@grant` appears in the API table below.
- [ ] Output does not depend on `@namespace`, `@connect`, or `@resource` in Quoid.
- [ ] If update metadata is emitted, URLs have stable clean pathnames and the
      version contains dotted integers only. Otherwise all update metadata is
      omitted.
- [ ] The compatibility report records ignored source metadata.

## GM API contract

The authoritative implementations are
[`api.js`](https://github.com/quoid/userscripts/blob/v4.8.6/src/ext/content-scripts/api.js),
the
[grant injector](https://github.com/quoid/userscripts/blob/v4.8.6/src/ext/content-scripts/entry-userscripts.js),
and the
[background handlers](https://github.com/quoid/userscripts/blob/v4.8.6/src/ext/background/main.js).
All modern methods below are Promise-based unless noted.

| API                                    | Status    | Required generated behavior / limitation                                                                                                                                                                             |
| -------------------------------------- | --------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GM.info`, `GM_info`                   | SUPPORTED | Object, nominally available without a grant. Do not depend on it in `page` world: that injection path inserts source text without the constructed API object. Grant `GM.info` and use `content` when it is required. |
| `GM.addStyle(css)`                     | DEGRADED  | Returns a Promise. Top-frame use is supported. Frame-specific insertion is affected by Safari's missing `frameId`; see [issue #755](https://github.com/quoid/userscripts/issues/755).                                |
| `GM.setValue(key, value)`              | SUPPORTED | Await it. Key must be a nonempty string; value must be JSON-serializable.                                                                                                                                            |
| `GM.getValue(key, defaultValue)`       | SUPPORTED | Await it. Returns stored value, default, or `undefined`.                                                                                                                                                             |
| `GM.deleteValue(key)`                  | SUPPORTED | Await it.                                                                                                                                                                                                            |
| `GM.listValues()`                      | SUPPORTED | Await it. Returns this filename prefix's keys.                                                                                                                                                                       |
| `GM.openInTab(url, openInBackground?)` | DEGRADED  | Await it. Resolves to Safari tab data; do not assume an immediate tab-control handle.                                                                                                                                |
| `GM.closeTab(tabId?)`                  | DEGRADED  | Await it. Defaults to the caller tab.                                                                                                                                                                                |
| `GM.getTab()`                          | DEGRADED  | Await it. Per-tab data is shared between userscripts and is proposed for deprecation in [issue #667](https://github.com/quoid/userscripts/issues/667).                                                               |
| `GM.saveTab(value)`                    | DEGRADED  | Await it. Same sharing/deprecation limitation as `GM.getTab`.                                                                                                                                                        |
| `GM.setClipboard(data, type?)`         | DEGRADED  | Uses deprecated `document.execCommand`; may fail without user interaction and is proposed for deprecation in [issue #655](https://github.com/quoid/userscripts/issues/655).                                          |
| `GM.xmlHttpRequest(details)`           | SUPPORTED | Promise augmented with `.abort()`. Always emit an explicit HTTP method. Destination website permission is required.                                                                                                  |
| `GM_xmlhttpRequest(details)`           | DEGRADED  | The only supported legacy `GM_*` operation besides `GM_info`; callback form returning `{ abort }`. Prefer the modern API.                                                                                            |

### Storage rules

- [x] Storage is backed by `browser.storage.local`; the extension manifest asks
      for
      [`unlimitedStorage`](https://github.com/quoid/userscripts/blob/v4.8.6/public/ext/safari-16.4/manifest.json).
- [x] Keys are prefixed with the sanitized userscript filename, not namespace.
- [x] Renaming a script changes its storage identity.
- [x] Removing a script does not remove its prefixed storage records.
- [x] There is no value-change-listener API.
- [ ] Generated code awaits all modern storage operations.
- [ ] A source API that expects synchronous storage is rewritten to async, or
      the generated runtime completes an async preload before starting the
      application and exposes a documented synchronous cache facade afterward.
- [ ] The converter MUST NOT implement `GM_getValue = GM.getValue`; a Promise is
      not a compatible synchronous return value.

### XHR rules

- [x] Quoid does not implement `@connect`. Safari extension host permission,
      not metadata, determines whether cross-origin XHR can bypass CORS.
- [x] The user must allow Userscripts on the destination origin or choose
      **Always Allow on All Websites**. See the confirmed behavior in
      [issue #897](https://github.com/quoid/userscripts/issues/897).
- [x] The implementation transports text, Blob, ArrayBuffer/views, FormData,
      URLSearchParams, and document responses, with documented event callbacks.
- [ ] Every generated request explicitly sets `method`, normally `"GET"`.
      **WORKAROUND:** 4.8.6 stringifies an omitted method before the background's
      intended default is applied.
- [ ] Generated code handles rejection, timeout, abort, and non-2xx status.
- [ ] Cross-origin acceptance is tested with the page and destination on
      different localhost ports.

### Unsupported GM surface

These are **BLOCKER** unless the converter emits and tests the listed portable
degradation:

| Unsupported API/family                                          | Allowed degradation                                                                                        |
| --------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `GM_getValue`, `GM_setValue`, `GM_deleteValue`, `GM_listValues` | Async rewrite or prehydrated cache facade; never a direct alias.                                           |
| `GM_addStyle`, `GM_openInTab`, `GM_setClipboard`                | Internal wrapper around the modern Promise API when call-site semantics permit it.                         |
| `unsafeWindow`                                                  | No general fallback. Use page world without GM APIs, or report the capability as blocked.                  |
| `GM.registerMenuCommand`, `GM_registerMenuCommand`              | Explicit in-page control only; report loss of manager-menu integration.                                    |
| `GM.notification`, `GM_notification`                            | In-page notification or Web Notifications after permission/user activation; report degradation.            |
| `GM.download`, `GM_download`                                    | User-initiated Blob/anchor flow or `GM.openInTab`; report filename, gesture, and cross-origin differences. |
| `GM.getResourceText`, `GM.getResourceUrl`, legacy resource APIs | Bundle the resource into the generated artifact.                                                           |
| Value-change listeners                                          | Same-page internal event bus only; report lack of cross-page/cross-tab observation.                        |
| `GM.addElement`, cookie APIs, web-request APIs                  | Use a verified native-page operation where equivalent; otherwise block.                                    |

## Injection world, CSP, frame, and timing contract

Quoid 4.8.6 selects an execution world as follows:

```text
@inject-into content ----------------------> isolated content world + grants
@inject-into page -------------------------> page world; grants are removed
auto + at least one valid grant -----------> forced to content world
auto + no valid grants --------------------> page world
                                               |
                                               +-- detected script CSP failure
                                                   retries in content world
```

### World constraints

- **SUPPORTED:** content-world code can use granted GM APIs and manipulate the
  shared DOM.
- **BLOCKER:** content-world code cannot directly read or replace page-world
  JavaScript globals. Quoid has no `unsafeWindow` implementation. See
  [issue #252](https://github.com/quoid/userscripts/issues/252).
- **DEGRADED:** page-world code sees native page globals but receives no GM
  APIs. Any declared grants are removed.
- **BLOCKER:** Quoid 4.8 cannot safely provide page-world globals and privileged
  GM APIs in the same execution context.
- [ ] A conversion needing both worlds is reported as blocked unless it has a
      narrow, application-specific, reviewed data bridge.
- [ ] A bridge MUST expose data only, authenticate/validate its messages, treat
      page data as hostile, and MUST NOT expose privileged GM operations to page
      code.

### CSP constraints

- **DEGRADED:** page-world injection appends an inline `<script>` and is subject
  to the page's `script-src` policy.
- **DEGRADED:** `auto` listens for a security-policy violation and may retry all
  `auto` scripts in content world.
- **DEGRADED:** the fallback is heuristic. It may react to an unrelated
  violation, miss the relevant violation, or cause duplicate startup.
- **BLOCKER:** 4.8.6 has no general page-world CSP bypass. A possible
  `browser.scripting.executeScript({ world: "MAIN" })` redesign is only tracked
  in [issue #954](https://github.com/quoid/userscripts/issues/954).
- **WORKAROUND:** generated top-frame manifest CSS uses `GM.addStyle`; the
  current local Safari/Quoid acceptance confirms that it applies under
  `style-src 'none'`. Matching subframes use a document-local `<style>` because
  4.8.6 can otherwise resolve `GM.addStyle` while styling the top document;
  the fallback remains subject to the child document's style CSP.
- [ ] Generated startup is idempotent even if Quoid invokes it twice.
- [ ] Strict-CSP acceptance uses at least `script-src 'none'` and verifies that
      the compatibility report matches observed execution.
- [ ] Embedded image/font/media URLs are tested under the page's relevant CSP;
      bundling bytes does not itself bypass page CSP.

### Timing and frames

- **DEGRADED:** the extension content loader starts at `document_start`, but it
  must asynchronously request code from the native host before execution.
- **BLOCKER:** Quoid cannot guarantee execution before page scripts. Confirmed
  in [issue #623](https://github.com/quoid/userscripts/issues/623) and tracked
  as an upstream limitation in [issue #756](https://github.com/quoid/userscripts/issues/756).
- [x] `document-end` waits for `DOMContentLoaded` when necessary.
- [x] `document-idle` waits for `document.readyState === "complete"`.
- [x] Scripts run in matching subframes unless `@noframes` is present.
- **DEGRADED:** `GM.addStyle` cannot reliably target the calling subframe.
- [ ] Hooks that must beat page initialization are reported as timing blockers.
- [ ] Output does not rely on cross-script `@weight` ordering.
- [ ] Output is an explicit async IIFE; it does not use top-level `await`, which
      shipping 4.8.6 executes through `Function(...)` without v5's async wrapper.

WebKit's proposed WebExtensions `userScripts` API would improve isolation,
true `document-start`, and CSP behavior, but
[WebKit bug 271472](https://bugs.webkit.org/show_bug.cgi?id=271472) remained
`NEW` at the audit date. It is not part of this contract.

## Required generated-script behavior

An artifact claiming Quoid 4.8 compatibility MUST satisfy every item below.

### Packaging and bootstrap

- [ ] Produce one self-contained `.user.js` file.
- [ ] Bundle JavaScript, CSS, JSON, images, fonts, and other required static
      resources; do not emit `@require` or `@resource` dependencies.
- [ ] Wrap bootstrap in an async IIFE compatible with Safari and Quoid 4.8.6.
- [ ] Install a unique, non-page-controlled exactly-once startup guard before
      initializing background/content orchestration.
- [ ] Complete all required asynchronous storage hydration before extension
      application code starts.
- [ ] Feature-detect any web-platform fallback. For example, install a scoped
      `requestIdleCallback` fallback only when the converted application needs it
      and the browser lacks it.
- [ ] Preserve deterministic source-file order inside the single bundle rather
      than relying on manager script order.
- [ ] Syntax-check the final artifact after minification/beautification.

### World and grants

- [ ] If any privileged API is needed, emit `@inject-into content` explicitly.
- [ ] Emit only the modern Quoid grants actually used. `GM.info` may be granted
      explicitly when code relies on it.
- [ ] If page globals are required and no GM capability is required, emit
      `@inject-into page` explicitly and report the CSP exposure.
- [ ] Never claim `unsafeWindow` compatibility in content world.
- [ ] Never expose a privileged bridge to page-controlled code.

### API and lifecycle

- [ ] Every emulated WebExtension API is classified as `native-equivalent`,
      `emulated`, `degraded`, or `unsupported` in the conversion report.
- [ ] Persistent background pages/service workers are reported as degraded to
      page lifetime; state required across pages is externalized to storage.
- [ ] Native messaging, declarative network interception, blocking webRequest,
      true browser-wide tab enumeration, browser chrome UI, and unrestricted
      downloads are blockers unless an application-specific tested degradation is
      selected.
- [ ] Runtime listeners are registered before dependent content code starts.
- [ ] SPA navigation, frame injection, reload, and duplicate-start behavior are
      tested when the source extension depends on them.
- [ ] No unsupported GM global is referenced on an unguarded execution path.
- [ ] Degraded features remain visible to the user; no silent no-op shims.

## Installation and update acceptance

### Remote/local-web installation

Quoid's popup recognizes a userscript when the current URL's **pathname** ends
in `.user.js`, then refetches the source rather than trusting rendered DOM.

- [ ] The local web UI exposes a real endpoint such as
      `http://127.0.0.1:<port>/generated/<name>.user.js`.
- [ ] Do not rely exclusively on a Blob URL or a query parameter ending in
      `.user.js` for one-click installation.
- [ ] The endpoint returns status 200 and the raw script body.
- [ ] Userscripts has Safari website permission for the local origin.
- [ ] Open the `.user.js` URL in normal Safari, open the Userscripts toolbar
      popup, review the metadata, and confirm installation.

### Direct-file installation

- [ ] Discover the configured directory from Userscripts Settings rather than
      assuming a path.
- [x] The observed default on this Mac was
      `~/Library/Containers/com.userscripts.macos.Userscripts-Extension/Data/Documents/scripts`.
- [ ] Copy a uniquely named `.user.js` fixture into that directory.
- [ ] Open and fully load the Userscripts popup once after external file edits;
      Quoid documents this refresh requirement.
- [ ] Confirm the fixture appears, is enabled, and matches only intended URLs.
- [ ] Remove only the uniquely named fixture after the run and refresh the
      popup again.

### Updates and size

- **DEGRADED:** automatic update checks are disabled in stable 4.8.6 because a
  resource fetch can block extension operation for up to 30 seconds. See
  [issue #894](https://github.com/quoid/userscripts/issues/894). Manual update
  checks remain.
- [ ] Locally generated output omits update metadata unless a persistent update
      service is deliberately provided.
- [ ] No generated artifact relies on refreshing an unchanged `@require` URL.
- [x] No explicit macOS script-byte limit is documented or enforced in source.
      Entire matching scripts still cross the native-message boundary, so memory
      and latency are practical limits.
- [ ] Test the pinned RES-sized artifact (currently approximately 8.8 MB) and synthetic
      5 MB and 10 MB artifacts. Record injection time and failure diagnostics.
- [ ] Do not infer macOS safety from the iOS 80 MB process limit. The 4.8.6
      [memory fix](https://github.com/quoid/userscripts/pull/900) and
      [follow-up](https://github.com/quoid/userscripts/pull/901) reduce pressure but
      do not define a guaranteed script-size ceiling.

## Local Mac validation procedure

### 1. Verify the real target

```sh
/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' \
  /Applications/Userscripts.app/Contents/Info.plist
safaridriver --version
pluginkit -m -A -D -i com.userscripts.macos.Userscripts-Extension
```

Acceptance:

- [ ] Userscripts reports `4.8.6` for the normative run, or the result is labeled
      against the different version actually tested.
- [ ] Safari extension registration is present and enabled.
- [ ] Userscripts injection is enabled.
- [ ] Safari grants the extension access to fixture page and XHR destination
      origins; use **All Websites** for the full cross-origin matrix.

### 2. Static and emulated checks

- [ ] Unit-test metadata, grants, match/exclude normalization, source order,
      async bootstrap, and capability-report classifications.
- [ ] Parse the final output as JavaScript.
- [ ] Run the generated runtime under a Quoid API emulator with Promise-only
      storage and the exact supported API list.
- [ ] Run the converter web UI and portable runtime fixtures under local
      Playwright Chromium, Firefox, and WebKit projects.

### 3. Manager-native fixtures in normal Safari

Use unique script names and isolated localhost ports. Required fixtures:

- [ ] normal page: initialization and expected DOM mutation;
- [ ] strict CSP: `script-src 'none'` and relevant style/image restrictions;
- [ ] early page script: record whether a page hook wins the start race;
- [ ] top page plus matching/nonmatching iframe, with and without `@noframes`;
- [ ] cross-origin XHR on a second port, testing allowed and denied permission;
- [ ] storage set/get/delete/list across reload and script rename;
- [ ] excluded URL and unmatched URL: zero application side effects;
- [ ] duplicate-injection trigger: exactly one application instance;
- [ ] generated popup/options surface, keyboard access, and SPA remount if used;
- [ ] pinned real-application smoke, including RES initialization, settings
      visibility, persistence, and excluded URLs.

Capture, per fixture:

- [ ] generated compatibility report;
- [ ] Safari page-console errors;
- [ ] Userscripts background/native errors where relevant;
- [ ] DOM/behavior assertion result;
- [ ] manager version, Safari version, output hash, and output size.

### 4. Automation boundary

**Playwright WebKit is not Safari.** Playwright states that its WebKit build is
derived from WebKit main and that it
[does not work with branded Safari](https://playwright.dev/docs/browsers#webkit).
Playwright also documents browser-extension loading only for
[Chromium persistent contexts](https://playwright.dev/docs/chrome-extensions).

- [x] Playwright WebKit is valid WebKit-engine regression coverage.
- [ ] A Playwright WebKit pass MUST NOT be recorded as Safari or Quoid manager
      acceptance.
- [ ] Quoid injection, native messaging, website permissions, and popup install
      are verified in actual Safari with the actual manager.
- [ ] `safaridriver` may be used for focused web-content checks, but its
      automation windows are
      [isolated from normal browsing settings and data](https://developer.apple.com/documentation/safari-developer-tools/webdriver).
      Do not assume they inherit the installed extension or its permissions; prove
      that for the session or use normal Safari with a small manual/AppleScript
      harness.
- [ ] Keep the manager-native suite focused and local to this Mac; no operating
      system matrix is required.

## Release gate

A release may claim **Quoid Userscripts 4.8 / Safari compatible** only when:

- [ ] all applicable **SUPPORTED** items pass;
- [ ] every **DEGRADED** behavior is surfaced in the conversion report and its
      chosen fallback has an acceptance test;
- [ ] every **BLOCKER** prevents an unconditional compatibility claim;
- [ ] the artifact runs without uncaught startup errors in actual Safari with
      Quoid 4.8.6;
- [ ] no unsupported legacy GM global is reached;
- [ ] match, exclusion, frames, CSP, storage, XHR permission, reload, and
      exactly-once tests pass;
- [ ] Playwright results and actual Safari/Quoid results are reported
      separately;
- [ ] manager version, Safari version, source revision, output hash, size, and
      known degradations are recorded.
