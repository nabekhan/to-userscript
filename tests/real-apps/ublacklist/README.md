# uBlacklist real-app runtime test

This harness converts the checksum-pinned official uBlacklist 10.0.2 Chrome
release and executes the generated userscript in Chromium, Firefox, and
Playwright WebKit. It uses a deterministic Google-shaped results page whose
selectors match the production SERPINFO bundled by that release.

The positive assertions exercise result discovery, foreground controls,
stored-rule filtering, dynamic-result filtering, and show/hide interaction.
This is Quoid 4.8 manager emulation, not a second native Safari acceptance
test.

The suite also records one stable negative behavior: uBlacklist dynamically
imports its packaged block-dialog module through `runtime.getURL`. Bundled
resources have data/blob URLs rather than an extension module realm, so that
module cannot see the isolated WebExtension proxy and the add dialog does not
open. The compatibility report classifies `webAccessibleResources` as partial,
and the converter documents the same data/blob limitation for `runtime.getURL`.
Making this appear to work would require leaking privileged globals or a
general module rewrite, neither of which is an honest bounded polyfill.

Run once with network access to populate the checksum-verified corpus cache:

```sh
npx playwright test --config tests/real-apps/ublacklist/playwright.config.js
```

Repeat without network access:

```sh
TO_USERSCRIPT_CORPUS_OFFLINE=1 npx playwright test --config tests/real-apps/ublacklist/playwright.config.js
```

No third-party archive or generated artifact is committed. The full extension
is still reported as blocked because its service-worker lifecycle, alarms,
declarative networking, identity, scripting, and unlimited storage cannot be
faithfully reproduced by a page-scoped userscript.
