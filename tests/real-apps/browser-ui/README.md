# Browser UI to runtime pipeline

This opt-in Playwright suite verifies more than a successful build. A setup
project checksum-verifies the official release ZIPs for JSON Formatter 2.2.0,
uBlacklist 10.0.2, and Video Speed Controller 0.11.1; feeds each exact archive
through the real browser UI; and captures both downloads. The Chromium,
Firefox, and WebKit runtime projects then execute each exact downloaded
`.user.js` in the narrow Quoid 4.8 manager emulator.

The runtime assertions cover JSON formatting and controls, uBlacklist result
discovery and dynamic rule filtering, and Video Speed Controller rendering,
keyboard controls, seeking, visibility, and dynamically inserted videos.

Third-party source archives and generated artifacts remain in ignored cache and
test-results directories. They are never committed.

Run against a local production preview:

```sh
TO_USERSCRIPT_CORPUS_OFFLINE=1 npx playwright test --config tests/real-apps/browser-ui/playwright.config.js
```

Run the same conversion and runtime proof against a deployed site:

```sh
TO_USERSCRIPT_CORPUS_OFFLINE=1 TO_USERSCRIPT_WEB_URL=https://nabekhan.github.io/to-userscript/ npx playwright test --config tests/real-apps/browser-ui/playwright.config.js
```

Omit `TO_USERSCRIPT_CORPUS_OFFLINE=1` on the first run to download the pinned
archive. A supplied `TO_USERSCRIPT_WEB_URL` disables the local preview server.
The receipt records source and download SHA-256 hashes under
`test-results/browser-ui-artifacts/`.
