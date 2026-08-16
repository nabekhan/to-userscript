# Return YouTube Dislike runtime slice

This opt-in suite converts the official Return YouTube Dislike 4.0.4 Chrome
release and loads the exact generated userscript in local Playwright Chromium,
Firefox, and WebKit under the narrow Quoid 4.8 API emulator.

It uses a controlled YouTube watch-page DOM and routed responses for the
project's public selector and vote endpoints. The upstream content script—not
fixture code—must add a visible dislike count and like/dislike ratio bar. The
suite also verifies that the official archive's missing `menu-fixer.js` and
`ryd.script.js` declarations remain explicit in the compatibility report.

Run it from the repository root:

```sh
npx playwright test \
  --config tests/real-apps/return-youtube-dislike/playwright.config.js
```

After the pinned archive has been cached, require an offline run with:

```sh
TO_USERSCRIPT_CORPUS_OFFLINE=1 npx playwright test \
  --config tests/real-apps/return-youtube-dislike/playwright.config.js
```

This is a foreground behavior slice, not a claim that the complete extension
works as a userscript. The report remains `blocked` because the service worker,
toolbar action, external messaging, identity, lifecycle, and selected runtime
and tab APIs have no full userscript equivalent. Playwright WebKit is not
Safari, and the manager emulator is not the real Userscripts extension.
