# Extension to Userscript

A safety-focused fork of
[`Explosion-Scratch/to-userscript`](https://github.com/Explosion-Scratch/to-userscript)
that converts a WebExtension into a single userscript for
[`quoid/Userscripts`](https://github.com/quoid/userscripts) on Safari.

Conversion is best-effort, not a claim that every browser extension can become
a userscript. The converter statically reports supported, partial, and
unsupported capabilities instead of silently treating browser-only APIs as if
they worked.

## Local browser app

Use the hosted converter at
**[nabekhan.github.io/to-userscript](https://nabekhan.github.io/to-userscript/)**,
or run the same static app locally. In both cases, conversion stays in the
browser; there is no upload or conversion server.

The static web interface accepts ZIP, XPI, CRX2, CRX3, and unpacked-folder input.
Archive reading, analysis, and conversion run in a dedicated browser worker;
extension files are never uploaded. It exports both the `.user.js` artifact and
a deterministic compatibility report.

```bash
npm install
npm run web:dev
```

Build or test the production site with:

```bash
npm run web:build
npm run test:web:e2e
```

The static build is written to `dist/web`. See
[`docs/browser-ui.md`](docs/browser-ui.md) for archive limits and deployment
details.

## CLI

Node.js 20.19 or newer is required.

```bash
npm install
node src/cli/index.js convert ./unpacked-extension \
  --output ./converted.user.js \
  --compatibility-report ./converted.compatibility.json
```

Accepted sources are an unpacked directory, `.zip`, `.xpi`, `.crx`, direct
archive URL, Chrome Web Store page, or Firefox Add-ons page. Useful options:

- `--fail-on-blocked` refuses to write a userscript when required capabilities
  are unsupported.
- `--locale en` selects a packaged extension locale.
- `--minify` or `--beautify` post-processes the output.
- `--force` permits replacing the exact requested output file.
- `--keep-temp` retains temporary CLI input for debugging.

The pre-existing `vanilla` CLI target remains available for upstream
compatibility, but it is not the Safari/Quoid target covered by the browser app
or manager-native acceptance tests.

## What is implemented

- Independent `content_scripts` registrations with match/exclude patterns,
  include/exclude globs, frames, file order, and `run_at` scheduling.
- Async Quoid GM storage and privileged XHR adapters.
- Page-lifetime runtime messaging and a pseudo-background context, both
  explicitly reported as narrower than a real extension.
- Packaged assets, localized strings, content CSS, and sandboxed popup/options
  pages bundled into one artifact.
- Authenticated, source-gated iframe bridges and closed-shadow in-page UI.
- ZIP/CRX traversal, symlink, truncation, count, per-entry, total-size, and
  compression-ratio defenses.
- Deterministic Quoid capability analysis with evidence locations.

Unsupported APIs fail explicitly. The generated report is the source of truth;
do not infer support from the presence of a `chrome.*` property.

## Important Safari limitations

Tests on this Mac with Safari and Userscripts 4.8.6 confirm:

- Quoid `document-start` is best-effort and can execute after page code and
  after the document has completed loading.
- Top-frame manifest CSS is inserted with `GM.addStyle`, including on a page
  with strict `style-src 'none'`. Subframes use a document-local `<style>`
  fallback because Quoid 4.8 can otherwise acknowledge `GM.addStyle` while
  applying it to the top document; that subframe fallback remains subject to
  the subframe page's style CSP.
- Converted JavaScript can still run in Quoid's content world on a strict-CSP
  page.
- Sandboxed popup/options pages work normally, but inherited strict
  `script-src 'none'` can block their inline bootstrap. The generated modal
  reports that blocked state instead of appearing silently functional.
- Background pages and service workers cannot remain alive independently of a
  matching browser page.
- Browser-wide tabs, windows, history, identity, scripting, native messaging,
  request interception, and similar extension privileges have no equivalent.

Playwright WebKit is useful engine coverage but is not Safari and does not load
the real Userscripts extension. The separate Safari harness records
manager-native observations.

## Tests

```bash
npm test
npm run test:e2e
npm run test:web:e2e
npm run web:build
```

The Playwright suites are local to this Mac and cover Chromium, Firefox, and
WebKit. The real Safari harness is intentionally separate:

```bash
node tests/safari/smoke.mjs --check
node tests/safari/smoke.mjs --smoke
```

Read [`tests/safari/README.md`](tests/safari/README.md) before the smoke run; it
installs one uniquely named fixture into the configured Userscripts directory
and removes only that validated fixture.

The opt-in pinned six-entry corpus covers a simple MV3 fixture, Web Search
Navigator 0.5.2, and official releases of RES 5.24.10, uBlock Origin 1.73.0,
Dark Reader 4.9.129, and JSON Formatter 2.2.0:

```bash
node tests/corpus/run-corpus.js
node tests/corpus/run-corpus.js --offline
```

All six currently convert and pass a generated-code syntax check. The simple
fixture is rated degraded; the five real extensions are rated blocked. These
are conversion and static-analysis results, not browser-runtime proof.

Opt-in runtime slices use the unchanged generated artifacts in local
Playwright Chromium, Firefox, and WebKit. Web Search Navigator and JSON
Formatter exercise supported foreground behavior; negative Dark Reader and
uBlock Origin smokes confirm that blocked conversions do not masquerade as
working browser-level extensions. See
[`tests/corpus/README.md`](tests/corpus/README.md) for the exact commands and
scope boundaries.

## Design documents

- [`docs/quoid-safari-4.8-profile.md`](docs/quoid-safari-4.8-profile.md) —
  normative manager contract and primary-source research.
- [`docs/compatibility-roadmap.md`](docs/compatibility-roadmap.md) — scope,
  acceptance gates, and remaining work.
- [`docs/browser-ui.md`](docs/browser-ui.md) — local-only web architecture and
  browser input limits.
- [`docs/tampermonkey-black-box.md`](docs/tampermonkey-black-box.md) —
  observation-only results from running one unchanged Quoid artifact in actual
  Chrome and Firefox; Tampermonkey is not a supported output target.
- [`docs/res-userscript-comparison.md`](docs/res-userscript-comparison.md) —
  comparison with the bespoke RES userscript fork and the functionality that a
  generic Quoid conversion cannot preserve.
- [`docs/validation-2026-08-15.md`](docs/validation-2026-08-15.md) — exact
  automated, corpus, and manager-native results for this overhaul.

Review generated code and its compatibility report before installing it.
