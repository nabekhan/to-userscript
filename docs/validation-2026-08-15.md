# Validation record — 2026-08-15

This record covers the `codex/compatibility-overhaul` branch on the local
Apple-silicon Mac used for development. The maintained userscript target is
Quoid Userscripts; Tampermonkey testing is observation-only.

## Automated checks

| Check                               | Result                                                                          |
| ----------------------------------- | ------------------------------------------------------------------------------- |
| Vitest unit and contract suite      | 26 files, 312 tests passed                                                      |
| Generated-runtime manager emulation | 21/21 passed: 7 each in Playwright Chromium, Firefox, and WebKit                |
| Local web UI                        | 3/3 passed: conversion and both downloads in Chromium, Firefox, and WebKit      |
| Visible UI to exact runtime         | 21/21 passed locally for JSON Formatter, uBlacklist, and Video Speed Controller |
| Vite production build               | Passed                                                                          |
| npm dependency audit                | 0 known vulnerabilities                                                         |

The Playwright projects are engine coverage. In particular, Playwright WebKit
is not branded Safari and does not load the installed Userscripts extension.
The 21-case UI pipeline drives the visible converter, captures its exact
`.user.js` and compatibility-report downloads, and then executes the downloaded
userscript—not a separately generated substitute—in each runtime project. The
deployed Pages URL requires the same suite to be rerun after the final commit
has deployed; that hosted recheck is not folded into this local result.

## Actual Safari and Quoid

A generated fixture from the manager-native validation sequence passed in
normal Safari 26.6 with Quoid Userscripts 4.8.6 (build 136). The run used
guarded Apple Events, not Playwright, SafariDriver, or CUA.

- run ID: `20260815222146-71089-c9b0e8f4`;
- status: `pass`;
- fixture size: 214,242 bytes;
- fixture SHA-256:
  `7f15d6ba2c1542fe4e559e26a7dcbdc2e89251d2df35dbc9905e48bbca0341b1`;
- result SHA-256:
  `a765cf792f499e182cd507a08abaca53dccf5e76e78fcbca7f6a41b0a64b85e0`.

Observed passes include Promise storage, cross-origin GM XHR, normal and
strict-CSP top-frame CSS, top and matching-child-frame execution/CSS, a normal
sandboxed options modal over the private bridge, a diagnosed strict-CSP modal
failure, and fixture/tab/server cleanup.

The run also confirms the important timing limitation: Quoid's
`document-start` ran at `readyState=complete` after the page's early marker.
The generated metadata is therefore preserved, but true pre-page ordering is
not promised.

The exact result is retained locally below the ignored
`tests/safari/.cache/` directory. It is not committed because manager-native
run artifacts contain machine-local paths and diagnostics.

Later regression-backed changes include update-stable extension identity,
top-frame-only popup/options controls, WebExtension resource-path parity,
AST-backed classic-script declaration sharing, generated-runtime-only
`StorageArea.onChanged`, native manager-realm `Document` identity, and paired
idle-callback handling. The current generated runtime passes its manager
emulation suite in all three Playwright engines, and the classic-script repair
is also exercised by Web Search Navigator below. Safari was not relaunched to
avoid further UI automation and permission prompts, so the native result above
is retained as a narrow observation of its exact recorded artifact—not
relabeled as an end-to-end run of every final source change.

## Pinned application corpus

Every artifact was checksum-verified, converted, and syntax-checked. These are
static conversion checks, not claims that the applications work at runtime.

| Application                      | Quoid assessment | Required blockers | Conversion               |
| -------------------------------- | ---------------- | ----------------: | ------------------------ |
| Dark Reader 4.9.129              | blocked          |                18 | succeeded; syntax passed |
| JSON Formatter 2.2.0             | blocked          |                 2 | succeeded; syntax passed |
| Reddit Enhancement Suite 5.24.10 | blocked          |                15 | succeeded; syntax passed |
| Return YouTube Dislike 4.0.4     | blocked          |                 7 | succeeded; syntax passed |
| Simple fixture                   | degraded         |                 0 | succeeded; syntax passed |
| uBlacklist 10.0.2                | blocked          |                 6 | succeeded; syntax passed |
| uBlock Origin 1.73.0             | blocked          |                 9 | succeeded; syntax passed |
| Video Speed Controller 0.11.1    | blocked          |                 7 | succeeded; syntax passed |
| Web Search Navigator 0.5.2       | blocked          |                 6 | succeeded; syntax passed |

The ignored stable-schema corpus summary records each exact generated byte
count and SHA-256. They are intentionally not copied from an earlier build
because generated-runtime changes alter every artifact; the final whole-corpus
run is the authoritative source for those values.

The real corpus exposed and now guards four earlier converter defects: analyzer
alias non-convergence on Dark Reader, root-relative WebExtension resource paths
used by uBlock Origin, nested CSS-relative font paths used by Dark Reader, and
classic-script lexical/function sharing used by Web Search Navigator. This
round additionally guards area-scoped storage change listeners, native
`Document` identity, paired native/approximate idle callbacks, and stale exact
web-accessible-resource declarations. Return YouTube Dislike's official ZIP
declares but does not contain `menu-fixer.js` and `ryd.script.js`; both losses
are omitted with explicit partial evidence instead of being fabricated.

RES's blocked result is expected: its official extension requires persistent
background behavior and browser-only action, download, history, identity,
permissions, scripting, tabs, webRequest, and windows capabilities. See the
[comparison with the bespoke RES userscript fork](res-userscript-comparison.md).

## Real-application runtime slices

The opt-in harnesses loaded unchanged generated corpus artifacts under the
narrow Quoid 4.8 emulator in local Playwright Chromium, Firefox, and WebKit:

- Web Search Navigator passed 3/3, exercising initial selection, next/previous
  navigation, search focus, storage save, and restoration after reload.
- JSON Formatter passed 6/6, exercising JSON detection/formatting, packaged
  CSS, storage, parsed/raw and collapse/expand controls, and an ordinary-HTML
  non-match case in each engine.
- uBlacklist passed 12/12, exercising result discovery, foreground controls,
  stored and dynamic rule filtering, show/hide interaction, the packaged
  dynamic-module boundary, and its still-blocked full report.
- Video Speed Controller passed 9/9, exercising the real open-shadow-root
  controller, speed/seek/visibility keys, and dynamically inserted videos.
- Return YouTube Dislike passed 6/6, exercising its real dislike count and
  ratio bar against routed selector/vote APIs plus both missing-resource
  findings and its still-blocked full report.
- Dark Reader and uBlock Origin negative smokes passed 6/6. Dark Reader did not
  restyle the controlled page, and uBlock Origin did not falsely block its
  ad-like resource. Both continued to disclose their `blocked` assessment.

These are deliberately scoped engine tests with manager emulation, not real
Safari/Quoid runs and not claims that blocked applications work in full.

## Supported claims and remaining boundaries

- ZIP/XPI/CRX/folder input, safe bounded extraction, conversion, reporting,
  and `.user.js` download are tested.
- Content registration, matching, ordering, storage, XHR, assets, local UI,
  private iframe messaging, and deterministic unsupported APIs have focused
  coverage.
- `storage.local.onChanged` and `storage.sync.onChanged` listener operations
  share the generated runtime's area-filtered change bus. They remain partial:
  notifications do not propagate through genuine browser contexts or other
  page lifetimes. Unknown event methods, byte accounting, and access-level
  controls remain unsupported.
- The current runtime exposes the manager realm's native `document` to retain
  DOM identity. `document.defaultView` therefore reaches the native manager
  window and escapes the synthetic extension-global proxy.
- A complete native `requestIdleCallback`/`cancelIdleCallback` pair is
  preserved. When either API is absent, both extension globals use a
  cancellable timeout fallback whose scheduling and deadline budget are only
  approximate.
- Safely contained exact packaged-resource declarations that are absent are
  omitted with visible report evidence; path traversal, non-file targets, and
  missing required scripts/pages still fail conversion.
- Persistent extension processes, true browser-wide privileges, genuine
  extension origins, and exact `document-start` ordering cannot be polyfilled
  by a Quoid userscript and remain visible in reports.
- Sandboxed options/popup inline code can be blocked when a page's strict CSP
  is inherited. The modal reports this condition.
- The unchanged Quoid output was also observed under Tampermonkey in actual
  Chrome and Firefox, but no Tampermonkey target, adapter, or compatibility
  promise was added. See the [black-box record](tampermonkey-black-box.md).
