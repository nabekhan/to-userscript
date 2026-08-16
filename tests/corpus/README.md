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
node tests/corpus/run-corpus.js --app ublacklist,video-speed-controller
node tests/corpus/run-corpus.js --app json-formatter
node tests/corpus/run-corpus.js --app return-youtube-dislike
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
- **uBlacklist 10.0.2** is pinned to tag `v10.0.2` and commit
  `7ca658d8936e8b1664bdb3a9bdc26cc0543e69ff`. The input is the official Chrome
  release asset. Its Google result discovery, stored rules, dynamic filtering,
  foreground controls, and packaged dynamic module provide both a substantial
  supported page slice and an explicit extension-origin module boundary.
- **Video Speed Controller 0.11.1** is pinned to tag `v0.11.1` and commit
  `8f9bc13cd1d8bad549795da265735159d9e9fad1`. The input is the official release
  asset. Its real HTML5-video controller exercises DOM identity, open shadow
  roots, keyboard controls, idle scheduling, storage events, and dynamically
  inserted media.
- **Return YouTube Dislike 4.0.4** is pinned to tag `v4.0.4` and commit
  `51afbdaee1bf88171ccca587dfede14dcb72a918`. The input is the official Chrome
  release asset. Its YouTube content script and public vote API provide a
  recognizable foreground behavior slice, while its service worker and other
  browser APIs keep the full compatibility result honestly blocked. The
  official ZIP also declares two packaged resources it does not contain; the
  converter reports both omissions rather than silently treating them as
  available.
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

An absent, safely contained, exact `web_accessible_resources` declaration is
omitted with deterministic `missing-packaged-resource` evidence and a visible
partial warning. Return YouTube Dislike's official archive currently exercises
that rule for `menu-fixer.js` and `ryd.script.js`. Unsafe paths, non-file exact
targets, and missing required content/background scripts or UI pages remain
fatal.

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
TO_USERSCRIPT_CORPUS_OFFLINE=1 npx playwright test \
  --config tests/real-apps/ublacklist/playwright.config.js
TO_USERSCRIPT_CORPUS_OFFLINE=1 npx playwright test \
  --config tests/real-apps/videospeed/playwright.config.js
TO_USERSCRIPT_CORPUS_OFFLINE=1 npx playwright test \
  --config tests/real-apps/return-youtube-dislike/playwright.config.js
TO_USERSCRIPT_REAL_APPS=1 npx playwright test \
  --config tests/real-apps/blocked/playwright.config.js
TO_USERSCRIPT_CORPUS_OFFLINE=1 npx playwright test \
  --config tests/real-apps/browser-ui/playwright.config.js
```

Web Search Navigator passes 3/3 and JSON Formatter passes 6/6. The newer
standalone slices pass 12/12 for uBlacklist, 9/9 for Video Speed Controller,
and 6/6 for Return YouTube Dislike. Each count spans Chromium, Firefox, and
WebKit. Their full reports remain blocked: the assertions prove only the named
foreground behavior and, for uBlacklist, the visible packaged-module boundary.
The Dark Reader/uBlock Origin suite is deliberately negative: it checks that
blocked conversions remain visibly blocked and do not falsely appear to
provide their defining browser-level behavior.

The browser-UI pipeline is a separate 21/21 acceptance suite. Its setup
project selects the exact pinned JSON Formatter, uBlacklist, and Video Speed
Controller archives in the visible converter, downloads both artifacts, and
then runs the exact downloaded userscripts in all three engines. Set
`TO_USERSCRIPT_WEB_URL=https://nabekhan.github.io/to-userscript/` to exercise
the deployed Pages build. Both the local preview and the deployed build from
commit `13f4011` passed the complete suite.
