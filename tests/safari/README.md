# Real Safari / Quoid 4.8 smoke harness

This focused harness checks the generated-script compatibility floor in
**normal Safari with the installed Quoid Userscripts extension**. It does not
use `safaridriver` or Playwright for manager-native acceptance. Playwright's
WebKit build is not Safari, and SafariDriver automation sessions do not prove
that the normal-profile extension and permissions are present.

The smoke fixture is uniquely named `TUS-Safari-Smoke-<run-id>.user.js`. The
runner converts `tests/safari/fixture-extension` with the current source tree,
creates one Safari document, binds two random loopback ports, and removes only
its exact, marker-validated fixture in a `finally` block. It also closes only
the Safari document and servers it created. The storage probe deletes its own
per-run keys. `SIGINT` and `SIGTERM` enter the same cleanup path; after a hard
crash, use the guarded `--cleanup` recovery command.

## 1. Read-only preflight

```sh
node tests/safari/smoke.mjs --check
```

`--check` does not create a file, open Safari, launch an app, or change a
setting. If Safari is already running, it asks only for the version via Apple
Events. It reports the observed default scripts directory on this Mac:

```text
~/Library/Containers/com.userscripts.macos.Userscripts-Extension/Data/Documents/scripts
```

If Userscripts Settings points elsewhere, pass the exact directory to every
command with `--scripts-dir PATH`.

## 2. Automated smoke in normal Safari

Before the first run:

1. In Safari, enable the Userscripts extension.
2. In the extension's website-access control, allow `127.0.0.1` on both ports,
   or select **Always Allow on All Websites** for this local test.
3. Enable **Develop > Allow JavaScript from Apple Events**. The preflight
   reports this setting but never changes it.

Run:

```sh
node tests/safari/smoke.mjs --smoke
```

The test covers:

- content-world execution and the Promise-based storage API;
- a page with strict `script-src 'none'`, `connect-src 'none'` CSP;
- computed manifest `content_scripts.css`: top-frame CSS uses `GM.addStyle`
  and is asserted on normal and `style-src 'none'` pages; matching subframes
  use a document-local style fallback and are asserted separately;
- a closed-shadow options modal with a script-capable, opaque-origin sandboxed
  `srcdoc` iframe: normal pages must report `data-to-userscript-ui-state=ready`;
  strict-CSP pages must report the known `blocked` state and visible diagnostic;
  both paths must close without reloading the page;
- injection into a matching same-origin iframe;
- observed `document-start` timing against an inline early-page marker;
- `GM.xmlHttpRequest` to a second localhost port whose response deliberately
  has no CORS allow-origin header.

External file changes may not appear until Quoid's toolbar popup fully loads.
If the first result is `needs-activation`, rerun interactively:

```sh
node tests/safari/smoke.mjs --smoke --manual-activation
```

When prompted, open the Userscripts toolbar popup in the newly created Safari
tab, verify the unique fixture is enabled, grant access to `127.0.0.1`, then
return to the terminal and press Enter. The runner navigates its tab again and
continues. It does not automate toolbar UI or alter unrelated tabs.

JSON results are written to the durable gitignored directory
`tests/safari/.cache/<run-id>.json`. Keeping manager-native evidence outside
Playwright's output tree prevents an engine-emulation run from erasing it. The
`observationPath` field states
`normal-safari-apple-events`; neither Playwright, SafariDriver, nor CUA is
credited.

The generated test artifact has one close-only instrumentation hook beside the
converter's modal orchestration. A DOM mutation invokes the generated
`closeOptionsModal` path so Apple Events can test a closed shadow-root modal
without coordinate clicks. The result records this instrumentation explicitly;
open, ready/blocked state, options execution, and all runtime behavior remain
the converter's unmodified output.

## 3. Guarded manual install and recovery cleanup

The normal `--smoke` path always cleans up. For debugging only, an explicit
manual install can persist a fixture so it can be inspected in the popup:

```sh
RUN_ID="manual-$(date +%Y%m%d%H%M%S)"
node tests/safari/smoke.mjs --install --run-id "$RUN_ID" --page-port 18180 --xhr-port 18181
```

This command does not start servers; it prints the URLs encoded in the fixture
and the exact recovery command. Open the Userscripts popup once after the copy.
Remove that exact fixture when finished:

```sh
node tests/safari/smoke.mjs --cleanup --run-id "$RUN_ID"
```

Cleanup derives one filename from a validated run ID, resolves its parent to
the selected scripts directory, verifies both its exact `@name` and embedded
run marker, and then unlinks it. It never enumerates, globs, or removes any
other userscript. If the file was modified or is not an identified smoke
fixture, cleanup refuses to remove it.

## Result interpretation

- `pass`: every required assertion passed in real Safari through Quoid. Normal
  options UI ran; the strict-CSP case visibly reported its expected blocked
  degradation; storage, CSS, iframe execution, and cross-origin XHR passed.
- `needs-activation`: the file was installed but Quoid did not inject it; open
  the toolbar popup and rerun with `--manual-activation`.
- `fail`: inspect each test's DOM observation and error fields. An XHR-only
  failure commonly means the destination origin lacks Safari website access.
- On the strict-CSP case, `blocked` is the expected diagnosed degradation:
  Safari blocks the inline bootstrap inherited by the `srcdoc` document. The
  test passes only if the limitation is surfaced visibly and the content script
  remains healthy; it does not mean the embedded options UI became functional.
- The timing row records whether the userscript saw the page's early marker.
  Even a locally observed win is not a guarantee; Quoid 4.8 native messaging
  makes true pre-page `document-start` timing unavailable.

The normative compatibility assumptions and primary-source links are in
[`docs/quoid-safari-4.8-profile.md`](../../docs/quoid-safari-4.8-profile.md).
