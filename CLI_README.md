# Extension to Userscript CLI

The CLI converts a WebExtension into a self-contained `.user.js` for Quoid
Userscripts 4.8 on Safari. It can also download and safely extract extension
archives. Conversion is best-effort: the compatibility report, not successful
code generation alone, determines whether an extension is viable.

Node.js 20.19 or newer is required.

## Installation from this repository

```bash
npm install
npm link
to-userscript --help
```

Without a global link, replace `to-userscript` in the examples with
`node src/cli/index.js`.

## Quick start

```bash
# Convert an unpacked extension
to-userscript convert ./my-extension \
  --output ./my-extension.user.js \
  --compatibility-report ./my-extension.compatibility.json

# Convert a local CRX, XPI, or ZIP
to-userscript convert ./extension.xpi --output ./extension.user.js

# Convert a current Chrome Web Store URL
to-userscript convert \
  "https://chromewebstore.google.com/detail/name/abcdefghijklmnopqrstuvwxyzabcdef"

# Download an archive without converting it
to-userscript download \
  "https://addons.mozilla.org/firefox/addon/example/" \
  --output ./example.xpi
```

A source may be:

- an unpacked directory containing `manifest.json`;
- a local `.crx`, `.xpi`, or `.zip` archive;
- a direct HTTP(S) archive URL;
- a full `chromewebstore.google.com/detail/...` URL; or
- a full `addons.mozilla.org/.../addon/...` URL.

Bare store IDs and add-on slugs are not accepted; use the full store URL.

## `convert <source>`

```text
-o, --output <path>              Output path
    --minify                     Minify with Terser (default: false)
    --beautify                   Format with Prettier (default: false)
-t, --target userscript|vanilla  Build target (default: userscript)
    --compatibility-report <path> Write the static report as JSON
    --fail-on-blocked            Refuse output with required blockers
-l, --locale <locale>            Preferred extension locale
    --ignore-assets <extensions> Comma-separated asset extensions to omit
-f, --force                      Replace the exact requested output
    --keep-temp                  Retain temporary input for debugging
    --temp-dir <directory>       Parent for temporary conversion data
-v, --verbose                    Enable to-userscript debug logging
```

When `--output` is omitted, the filename is derived from the localized
extension name and version. Existing output is never overwritten unless
`--force` is supplied. Output and compatibility-report writes are atomic.

The `userscript` target is the maintained product and generates Quoid metadata
and modern Promise-based `GM.*` adapters. The pre-existing `vanilla` target is
retained only for upstream CLI compatibility; it is not covered by the Quoid
contract, the local web app, or manager-native acceptance.

Examples:

```bash
# Stop rather than writing a known-blocked result
to-userscript convert ./extension \
  --fail-on-blocked \
  --compatibility-report ./report.json

# Choose a packaged locale and beautify the artifact
to-userscript convert ./extension.zip --locale en --beautify

# Retain conversion input for a focused debugging session
to-userscript convert ./extension.crx --keep-temp --verbose
```

## `download <source>`

```text
-o, --output <path>  Output file or existing/delimited directory
    --extract        Extract into a name/version directory beside the archive
-l, --locale <id>   Preferred locale for the extracted directory name
-f, --force         Replace the exact output or extraction directory
-v, --verbose       Enable to-userscript debug logging
```

Downloads use bounded redirects and writes. Extraction applies entry-count,
per-entry, total-size, compression-ratio, traversal, symlink, duplicate-path,
and CRX-boundary checks. `--force` applies only to the resolved output target.

## `require <userscript>`

The legacy helper prints a metadata block whose `@require` points at a local
userscript:

```bash
to-userscript require ./path/to/script.user.js
```

## Conversion behavior

The converter parses Manifest V2 and V3 structures, but neither manifest
version implies compatibility. It implements a page-scoped subset including:

- independent content-script registrations, match/exclude filters, globs,
  frame selection, file order, and best-effort `run_at` scheduling;
- modern Quoid GM storage, privileged XHR, `GM.openInTab`, and `GM.addStyle`;
- page-lifetime runtime messaging and a pseudo-background context;
- packaged resources, localization, recursive HTML/CSS assets, content CSS,
  and sandboxed in-page options/popup pages; and
- deterministic capability findings with source evidence.

Browser-only APIs such as persistent workers, browser-wide tabs/windows,
identity, dynamic scripting, downloads, cookies, request interception, and
native messaging fail explicitly and appear in the report. A stub-shaped
property is not a claim of support.

Quoid's `document-start` is best-effort and can run after page code. Background
logic lasts only as long as a matching top-level page. Quoid does not implement
`@connect`; cross-origin requests depend on Userscripts and Safari website
permissions.

Other userscript managers are outside the converter's compatibility contract.
Any cross-manager run uses the unchanged Quoid output and is observation-only.

## Project layout

```text
src/cli/          CLI parsing, download, extraction, and workflow
src/browser/      In-memory converter used by the local web interface
src/templates/    Runtime and adapter templates embedded into output
web/              Static local-only browser interface
tests/            Unit, Playwright, Safari, and opt-in corpus coverage
```

Run the maintained checks with:

```bash
npm test
npm run test:e2e
npm run test:web:e2e
npm run web:build
```

See the main README and `docs/quoid-safari-4.8-profile.md` for exact support
claims and manager-native limitations.
