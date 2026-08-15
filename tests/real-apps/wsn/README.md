# Web Search Navigator runtime smoke

This opt-in harness runs the pinned, third-party **Web Search Navigator 0.5.2**
corpus application through the generated Quoid `.user.js`, rather than using a
synthetic extension. Before launching a browser it verifies:

- the pinned source archive and all three downloaded dependencies against
  `tests/corpus/apps.json`;
- the prepared extension tree against its corpus digest; and
- the ignored cached output byte-for-byte against a fresh conversion from the
  current source tree.

Populate the ignored corpus cache once (network access is needed on a cache
miss), then run the three local browser engines:

```sh
node tests/corpus/run-corpus.js --app web-search-navigator
npx playwright test --config tests/real-apps/wsn/playwright.config.js
```

Subsequent runs do not contact Google. Playwright intercepts the pinned app's
real `https://www.google.com/search*` match and returns the committed local DOM
fixture. The smoke observes initial selection, next/previous navigation,
search-box focus, and restoration of the last selected result through the
converted `storage.local` adapter.

## Scope

Chromium, Firefox, and WebKit results are browser-engine coverage under the
repository's narrow asynchronous Quoid 4.8 GM emulator. They are **not** real
Safari or real Quoid results. WebKit is not labeled Safari here.

The complete compatibility report remains authoritative: conversion is
**blocked** overall because required extension-only permission, scripting,
browser-tab/event, runtime, and `webNavigation` behavior cannot be reproduced
by a page-scoped userscript. This smoke deliberately proves only observable,
supported foreground behavior; it does not turn those blockers into passes.

No third-party application bytes are committed. Downloads, prepared sources,
reports, and generated userscripts stay below the ignored
`tests/corpus/.cache/` directory.

## Local observation — 2026-08-15

The final local Mac run passed once in each configured project: Chromium,
Firefox, and WebKit (**3/3**, 4.4 seconds total). It used the same 585,300-byte
generated artifact in every engine, with SHA-256
`ba15473396f46865880d2d77b9370aa4f7c20efd08b32a9778fc396f3ae1f9a1`.

The expected unsupported background permission/event calls remained visible
as diagnostics; they did not prevent the tested foreground navigation from
running. The compatibility report therefore remains `blocked`, even though
the supported foreground slice passed. Rebuilding after converter changes can
legitimately change the ignored artifact hash, so the preflight comparison is
the continuing source of truth.
