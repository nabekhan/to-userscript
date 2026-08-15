# Tampermonkey black-box observation

> **Observation only — Tampermonkey is not a supported output target.** The
> converter, browser UI, metadata contract, and generated runtime remain
> Quoid Userscripts-only. This report records what happened when one unchanged
> Quoid-generated `.user.js` was run in Tampermonkey; it does not define a
> Tampermonkey profile, adapter, output mode, or compatibility promise.

## Scope and provenance

The run took place on one Mac on 2026-08-15. Both tests used the exact same
frozen artifact generated during this overhaul from
`tests/safari/fixture-extension`:

- name: `TUS-Tampermonkey-Smoke-tmcompat-20260815214115-740a55d4`;
- version: `1.0.0`;
- size: 158,802 bytes;
- SHA-256:
  `14fe6b3dbd29686443b0720d54d0b18052aa0a50d2ab10ffc8b3dd3af516746c`;
- unchanged Quoid metadata, including `@inject-into content`,
  `@run-at document-start`, the six Quoid grants, and no `@connect` entry.

The hash above, rather than the later working tree, defines this observation.
The converter subsequently added a top-frame `GM.addStyle` path for manifest
CSS, so the strict-CSP CSS row below is evidence about this frozen artifact,
not a prediction for every newer output. A later artifact's real Safari/Quoid
validation and the exact changes that followed it are recorded separately in
the validation record.

No Tampermonkey-specific metadata, grant, adapter, branch, or source rewrite was
applied. The localhost fixture covered storage, a non-CORS cross-origin XHR,
manifest CSS, a sandboxed options page, a matching same-origin iframe, strict
CSP, and an inline early-page marker. It did not run Reddit Enhancement Suite;
the pinned corpus assesses RES conversion and static compatibility only.

| Environment | Observed software and transport                                                                                                                                                                                                      |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Chrome      | Actual installed Google Chrome 151.0.7922.138. Playwright attached over CDP to that branded browser; this was not Playwright Chromium or emulation. Official Chrome Web Store Tampermonkey 5.5.0 was installed through the store UI. |
| Firefox     | Actual installed Firefox 153.0.1 in headless display mode. Selenium 4.47.0 and geckodriver 0.37.1 drove that binary; this was not Playwright Firefox or emulation. Official signed AMO Tampermonkey 5.5.0 was installed permanently. |

The downloaded official Chrome package had SHA-256
`bcaec082c439e11c4df683f43d07e9ac3d4439251d72b91c5b452f977dac15d5`.
The signed Firefox XPI and the package installed in its profile both had
SHA-256
`190031c78dbc5696114835601f2c8e6b855ad1e134df5df278f8fc158c065908`;
Firefox reported `signedState=2`, version 5.5.0, and the add-on active.

Chrome rejected ChromeDriver's `--load-extension` path for branded Chrome, so
that fallback was not credited as a browser result. An initial store-installed
copy later became disabled when Chrome Content Verify reported missing
`icon_forbidden` image files and set disable reason 1024. The cause of those
missing files was not proven. The broken copy was removed once, Tampermonkey was
reinstalled from the official store, and all reported Chrome behavior came from
the clean installation: version 5.5.0 loaded from its extension URL, Chrome's
enable toggle was on, **Allow User Scripts** was on, and there were no current
disable reasons.

## Results

| Capability                    | Chrome 151 + TM 5.5.0                                                                                                                                                         | Firefox 153 + TM 5.5.0                                                                                                                                                                                                             |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Install unchanged artifact    | Installed through Tampermonkey's own confirmation UI; dashboard showed the exact name, version, and 159 KB rounded size.                                                      | Same.                                                                                                                                                                                                                              |
| Single execution and manifest | Ran once per matching top document; `runtime.getManifest()` returned the expected name.                                                                                       | Same.                                                                                                                                                                                                                              |
| Storage                       | Set/get/remove round trip passed.                                                                                                                                             | Passed on cold and warm runs.                                                                                                                                                                                                      |
| Cross-origin XHR              | Initially opened Tampermonkey's permission page because the Quoid artifact has no `@connect`. After **Allow once**, the non-CORS request returned 200 with the expected body. | The same permission page appeared. After **Temporarily allow**, the request passed; a fresh Firefox process prompted again, proving the decision was temporary.                                                                    |
| Normal-page manifest CSS      | Custom property `applied`; computed color `rgb(12, 34, 56)`.                                                                                                                  | Same, with one injected style node.                                                                                                                                                                                                |
| Strict-CSP manifest CSS       | Blocked by `style-src 'none'`; no custom property and the default black color remained.                                                                                       | Applied despite the same strict policy. This browser-specific observation is not a portable guarantee.                                                                                                                             |
| Normal options UI             | Host reached `ready`; embedded page posted `origin="null"` and the expected manifest name.                                                                                    | Same; its close control removed the host.                                                                                                                                                                                          |
| Strict-CSP options UI         | Host reached the converter's diagnosed `blocked` state; inline script/style CSP errors were observed.                                                                         | Same; visible status explained that site CSP could prevent the embedded page, and close still worked.                                                                                                                              |
| Matching iframe               | Top and same-origin child each ran once; both passed storage, XHR, and normal CSS.                                                                                            | Same.                                                                                                                                                                                                                              |
| `document-start` ordering     | Five of five repeated early-page runs started at `document.readyState=complete` after the inline head marker.                                                                 | Five warm normal plus five early-page repetitions all started at `complete`; all early runs observed the page marker. One earlier iframe-top sample started at `interactive`, but no repeated top-page probe started at `loading`. |

The timing result is the most important compatibility finding. Tampermonkey
accepted the `@run-at document-start` metadata, but this 158 KB generated bundle
did not reproduce extension-level early ordering in either actual browser.
Tampermonkey's own documentation describes `@run-at` as the first possible
moment and `document-start` as running as fast as possible, rather than an
absolute before-page-script guarantee.

The XHR prompt is also expected manager behavior. Quoid does not implement
`@connect`, so the Quoid-only generator correctly does not depend on it.
Tampermonkey does implement it and recommends declaring known destinations to
avoid its confirmation dialog. This test records that cross-manager friction;
it does not justify adding a Tampermonkey branch to the product.

## Persistent dedicated profiles

The drivers must reuse these exact test-only locations:

- Chrome:
  `$HOME/Library/Application Support/to-userscript-browser-tests/tampermonkey/chrome-profile`
- Firefox:
  `$HOME/Library/Application Support/to-userscript-browser-tests/tampermonkey/firefox-profile`

Neither profile is a personal browser profile. Automation must not discover,
copy, read, or modify unrelated profile data. A normal run must never reset
either directory. At cleanup, the uniquely named fixture was removed from each
Tampermonkey dashboard (and from Firefox's Tampermonkey Trash); Tampermonkey
itself remains installed, and all dedicated browser processes were closed.

Reset is an explicit, opt-in recovery operation only. With the matching
dedicated browser fully closed, move exactly one profile to a timestamped
backup; do not recursively delete it:

```sh
tm_test_root="$HOME/Library/Application Support/to-userscript-browser-tests/tampermonkey"

mv -- \
  "$tm_test_root/chrome-profile" \
  "$tm_test_root/chrome-profile.backup-YYYYMMDD-HHMMSS"

mv -- \
  "$tm_test_root/firefox-profile" \
  "$tm_test_root/firefox-profile.backup-YYYYMMDD-HHMMSS"
```

Choose only the browser being reset, replace the timestamp placeholder, and
retain the backup until the replacement profile is verified. No test command
performs these moves automatically.

## Primary sources

- [Official Chrome Web Store listing](https://chromewebstore.google.com/detail/tampermonkey/dhdgffkkebhmkfjojejmpbldmpobfkfo)
- [Official Mozilla Add-ons listing](https://addons.mozilla.org/en-US/firefox/addon/tampermonkey/)
- [Mozilla Add-ons API record](https://addons.mozilla.org/api/v5/addons/addon/tampermonkey/)
- [Tampermonkey `@run-at` documentation](https://www.tampermonkey.net/documentation.php?locale=en&q=run_at)
- [Tampermonkey `@connect` documentation](https://www.tampermonkey.net/documentation.php?locale=en&q=connect)
- [Tampermonkey Chrome **Allow User Scripts** FAQ](https://www.tampermonkey.net/faq.php?q=Q209)
- [Mozilla geckodriver prepared-profile documentation](https://firefox-source-docs.mozilla.org/testing/geckodriver/Profiles.html)
- [Mozilla remote-protocol security documentation](https://firefox-source-docs.mozilla.org/remote/Security.html)

Machine-readable observations from this run are gitignored under
`tests/tampermonkey/.cache/`, outside Playwright's automatically cleaned result
directory.
