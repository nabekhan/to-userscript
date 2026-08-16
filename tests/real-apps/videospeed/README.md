# Video Speed Controller real-app runtime test

This harness converts the checksum-pinned official Video Speed Controller
0.11.1 release asset and runs the unchanged generated userscript in Chromium,
Firefox, and Playwright WebKit. A deterministic local HTML5 video fixture
controls `readyState`, `duration`, `currentTime`, and `playbackRate`, so the
suite can test the extension's real controller without network media or codec
differences.

The assertions cover controller and open-shadow-root rendering, the default
`d`, `x`, and `v` keyboard actions, speed display updates, seeking, visibility
toggles, and controller attachment to a dynamically inserted video.

Run once with network access to populate the checksum-verified corpus cache:

```sh
npx playwright test --config tests/real-apps/videospeed/playwright.config.js
```

Repeat without network access:

```sh
TO_USERSCRIPT_CORPUS_OFFLINE=1 npx playwright test --config tests/real-apps/videospeed/playwright.config.js
```

No third-party archive or generated artifact is committed. This is Quoid 4.8
manager emulation, not native Quoid or Safari validation. The report still
classifies the complete extension as blocked because a page-scoped userscript
cannot preserve its requested MAIN-world execution, service-worker and
lifecycle semantics, toolbar action, fallback-origin matching, explicit file
scheme match, or every referenced runtime API.
