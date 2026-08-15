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

The repository's `pages.yml` workflow performs `npm ci` and the same
`npm run web:build` on pushes to `main` and the compatibility-overhaul branch,
then deploys only `dist/web` through GitHub Pages. There is no application
server in that deployment: conversion still happens entirely in the visitor's
browser.

## Deliberate limitations

- Static analysis cannot establish runtime reachability.
- Conversion does not make unsupported WebExtension APIs work; blocked output
  is downloadable for manual repair and is labeled accordingly.
- Folder drag-and-drop is not promised across browsers; the explicit folder
  picker is the supported directory path.
- Inputs are held in memory, so the limits above are intentionally lower than
  a native CLI can safely allow.
