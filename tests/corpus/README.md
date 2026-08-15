# Opt-in real-application corpus

This corpus exercises conversion and static compatibility reporting without
placing third-party extension code in the repository. It is deliberately not
part of `npm test`: it downloads pinned artifacts for several recognizable
open-source extensions, including a large release of Reddit Enhancement Suite.

Run the complete local corpus from the repository root:

```sh
node tests/corpus/run-corpus.js
```

Useful options:

```sh
node tests/corpus/run-corpus.js --app simple-fixture
node tests/corpus/run-corpus.js --app web-search-navigator,reddit-enhancement-suite
node tests/corpus/run-corpus.js --app ublock-origin,dark-reader
node tests/corpus/run-corpus.js --app json-formatter
node tests/corpus/run-corpus.js --offline
node tests/corpus/run-corpus.js --refresh
```

## Corpus applications

- **Simple corpus fixture** is a committed, minimal MV3 content-script
  extension used as a converter sanity check.
- **Web Search Navigator 0.5.2** is the medium open-source fixture, pinned to
  commit `ca5fea61533edce9b9fd0afeb15aeb59774785ea`. The runner downloads the
  source archive and the three exact dependency files that its upstream Gulp
  build copies into `src/`; every downloaded byte has a recorded SHA-256 in
  `apps.json`.
- **Reddit Enhancement Suite 5.24.10** is pinned to tag `v5.24.10` and commit
  `3ee047386f64f0d387d77b5ed71e7bcc550acd20`. The input is the project's actual
  official `chrome.zip` release artifact—not its separate userscript port.
- **uBlock Origin 1.73.0** is pinned to tag `1.73.0` and commit
  `ac55a03f7dbeb673b8b3daf46cb0d154b17c6b85`. The input is the upstream
  project's official Chromium release asset. Its persistent background page,
  blocking/network APIs, and multiple document-start registrations provide a
  deliberately difficult, network-heavy feature profile.
- **Dark Reader 4.9.129** is pinned to tag `v4.9.129` and commit
  `c2a707302a39b8047543712e9c582bac07835d34`. The input is the upstream
  project's official Chrome MV3 release asset. Its service worker, main- and
  isolated-world document-start scripts, frames, messaging, and styling logic
  complement the other corpus applications.
- **JSON Formatter 2.2.0** is pinned to tag `v2.2.0` and commit
  `6168195f0743a27800e613c029061aadd7508391`. The input is the upstream
  project's official `extension.zip` release asset. Unlike the deliberately
  browser-privileged applications above, it also supplies a realistic
  content-script application for interactive runtime checks.

The pinned URLs, versions, commits, licenses, and SHA-256 values live in
[`apps.json`](./apps.json). A checksum mismatch is fatal; the runner never
silently accepts changed upstream bytes.

## Local outputs

Downloaded archives, prepared extension trees, generated userscripts, and
detailed compatibility reports are written below `tests/corpus/.cache/`, which
is gitignored and is not removed by Playwright's normal `test-results` cleanup.
The stable-schema summary is written to
`test-results/corpus/summary.json` and records:

- source provenance and verified checksums;
- preparation or exact build blockers;
- input JavaScript file counts and sizes;
- Quoid Userscripts viability, blockers, and degraded capabilities;
- conversion status and elapsed time;
- generated size and SHA-256; and
- an independent JavaScript syntax result.

Compatibility blockers and conversion failures are corpus observations, so
they do not by themselves make the runner exit unsuccessfully. Download,
checksum, configuration, or harness failures do.

Conversion and generated-code syntax checks are not browser-runtime tests.
The corpus must not be cited as evidence that any converted extension works in
Safari, Userscripts, or another userscript manager.

## Opt-in runtime slices

Separate harnesses exercise unchanged generated corpus artifacts under a
narrow Quoid 4.8 API emulator in local Playwright Chromium, Firefox, and
WebKit. They do not turn Playwright WebKit into Safari or claim full extension
compatibility:

```sh
npx playwright test --config tests/real-apps/wsn/playwright.config.js
TO_USERSCRIPT_CORPUS_OFFLINE=1 npx playwright test \
  --config tests/real-apps/json-formatter/playwright.config.js
TO_USERSCRIPT_REAL_APPS=1 npx playwright test \
  --config tests/real-apps/blocked/playwright.config.js
```

The Web Search Navigator and JSON Formatter suites assert supported foreground
behavior. The Dark Reader/uBlock Origin suite is deliberately negative: it
checks that blocked conversions remain visibly blocked and do not falsely
appear to provide their defining browser-level behavior.
