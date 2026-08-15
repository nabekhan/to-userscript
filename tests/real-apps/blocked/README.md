# Blocked real-application runtime smoke

This opt-in Playwright suite injects the current pinned Dark Reader and uBlock
Origin conversions into a local page under the same narrow Quoid 4.8 API
emulator used by the deterministic fixture tests. It runs in Playwright
Chromium, Firefox, and WebKit.

It is deliberately a **negative/degradation smoke**. Passing means that:

- the cached output embeds the matching compatibility report;
- each conversion still declares itself `blocked` and emits that warning;
- Dark Reader does not restyle the probe page during the two-second observation
  window (the suite also records any explicit `NotSupportedError` diagnostics
  reached in a given engine); and
- uBlock Origin does not falsely appear to provide browser-level request
  blocking: an ad-like native page script reaches the server and executes.

This does not test a real userscript manager, real Safari, or the original
extensions. It is not evidence that either converted application works. The
native-resource assertions only demonstrate missing core behavior on this
controlled page; they are not comprehensive extension tests.

The generated wrapper's `complete` startup marker means only that its
orchestration promise settled. This suite records that marker but never treats
it as evidence that the original application works.

Prepare the pinned, checksum-verified corpus and run the suite:

```sh
node tests/corpus/run-corpus.js --app dark-reader,ublock-origin
TO_USERSCRIPT_REAL_APPS=1 npx playwright test \
  --config tests/real-apps/blocked/playwright.config.js
```

With an already populated cache, add `--offline` to the corpus command. Third-
party archives, generated userscripts, compatibility reports, and test
artifacts remain under ignored cache/result directories and are never committed.
