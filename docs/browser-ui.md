# Local browser interface

The deployed interface is available at
[nabekhan.github.io/to-userscript](https://nabekhan.github.io/to-userscript/).

The web interface in `web/` performs conversion in the browser. It has no
upload endpoint and does not call a conversion API. A dedicated Web Worker
unpacks the selected archive, builds an in-memory extension file map, runs the
same capability analyzer used by the CLI, and assembles the userscript from the
shared runtime templates.

## Inputs and outputs

- ZIP and XPI archives plus CRX2 and CRX3 packages are accepted.
- An unpacked directory can be selected where the browser exposes directory
  input (`webkitdirectory`).
- Output targets Quoid Userscripts 4.8 on Safari.
- Required partial and unsupported capabilities are shown before the download
  controls.
- The interface exports both a `.user.js` file and a deterministic
  `.compatibility.json` report.
- A safely contained, exact `web_accessible_resources` entry that is absent
  from the selected package is omitted with visible
  `missing-packaged-resource` evidence. Unsafe paths and missing required
  content/background scripts or UI pages still stop conversion.

CRX packages are treated as containers. The web converter locates the embedded
ZIP according to Chromium's documented CRX2/CRX3 layout, but it does **not**
verify the publisher signature. That limitation is included in the visible and
downloadable report. Chromium documents CRX3 as a magic value, version, bounded
little-endian header length, header, then ZIP payload in its
[`crx3.proto`](https://chromium.googlesource.com/chromium/src/+/HEAD/components/crx_file/crx3.proto).

## Browser safety boundaries

The archive reader rejects absolute paths, parent traversal, backslash path
ambiguity, duplicate normalized paths, multiple embedded manifests, and
control characters. It applies limits before decompression using fflate's ZIP
entry filter:

- 256 MiB archive input
- 10,000 entries
- 128 MiB per expanded entry
- 512 MiB total expanded data
- 1,000:1 maximum compression ratio for entries larger than 1 MiB
- 16 MiB maximum CRX header

The selected files remain browser objects or transferable buffers and are
never written to a server. Symlink metadata is inert because archives are not
extracted onto a filesystem. The implementation uses
[`fflate`](https://github.com/101arrowz/fflate) for local ZIP decompression.

## Build and test

```bash
npm run web:dev
npm run web:build
npm run test:web:e2e
```

Vite uses `base: "./"`, so the production output in `dist/web` can be hosted
under an arbitrary static path. This follows Vite's documented
[relative base](https://vite.dev/guide/build#relative-base) support. Opening a
module build directly from `file://` is not a supported deployment; serve the
directory with an ordinary local or static HTTP server.

The Playwright UI suite builds and serves the production bundle locally, then
checks conversion and both downloads in Chromium, Firefox, and WebKit. Unit
tests cover ZIP/XPI/CRX handling, path rejection, generated syntax, compatibility
reporting, and missing-file diagnostics.

The opt-in real-app pipeline goes beyond the build and basic fixture. A setup
project selects the checksum-pinned JSON Formatter 2.2.0, uBlacklist 10.0.2,
and Video Speed Controller 0.11.1 archives through the visible UI and captures
both downloads. Chromium, Firefox, and WebKit runtime projects then execute the
exact downloaded userscripts under the narrow Quoid emulator. The local preview
and the deployed GitHub Pages build from product commit `13f4011` each passed
21/21:

```bash
TO_USERSCRIPT_CORPUS_OFFLINE=1 npx playwright test \
  --config tests/real-apps/browser-ui/playwright.config.js
```

The same pipeline can target the deployed static site:

```bash
TO_USERSCRIPT_CORPUS_OFFLINE=1 \
TO_USERSCRIPT_WEB_URL=https://nabekhan.github.io/to-userscript/ \
npx playwright test --config tests/real-apps/browser-ui/playwright.config.js
```

That deployed run is meaningful only after the commit under test has finished
deploying. The recorded hosted run followed a successful Pages workflow and
executed the userscripts downloaded from the public URL, rather than locally
substituted artifacts. Playwright WebKit remains engine coverage; neither this
pipeline nor the basic UI suite loads Safari's installed Userscripts manager.
The recorded native Safari result therefore retains the exact-artifact boundary
described in [`validation-2026-08-15.md`](validation-2026-08-15.md).

The repository's `pages.yml` workflow performs `npm ci` and the same
`npm run web:build` on pushes to `main` and the compatibility-overhaul branch,
then deploys only `dist/web` through GitHub Pages. There is no application
server in that deployment: conversion still happens entirely in the visitor's
browser.

## Deliberate limitations

- Static analysis cannot establish runtime reachability.
- Conversion does not make unsupported WebExtension APIs work; blocked output
  is downloadable for manual repair and is labeled accordingly.
- Local/sync `StorageArea.onChanged` listener operations work only within the
  generated page-lifetime runtime and are reported as partial, not as
  browser-context-wide events.
- The generated extension scope exposes the native manager-realm `document`
  for DOM identity. `document.defaultView` therefore reaches the native
  manager window instead of the synthetic extension-global proxy.
- Native idle scheduling is used only when both `requestIdleCallback` and
  `cancelIdleCallback` exist; otherwise the extension scope receives a
  cancellable but timing-approximate fallback.
- Folder drag-and-drop is not promised across browsers; the explicit folder
  picker is the supported directory path.
- Inputs are held in memory, so the limits above are intentionally lower than
  a native CLI can safely allow.
