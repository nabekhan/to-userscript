# RES userscript comparison

This compares the converter's report for the official Reddit Enhancement
Suite 5.24.10 Chrome release with Alysson Souza's separate
`v5.24.8-userscript-2` release. It is a compatibility analysis, not a claim
that either artifact has complete RES functionality in Quoid Userscripts.

## Direct answer

The shortcomings overlap, but the outputs are not equivalent. The other RES
userscript is a bespoke source fork, not the result of a generic conversion
tool. Its main userscript commit changes 31 RES files, adds manager adapters,
rewrites settings and foreground entry points, and changes the build. The
release targets Greasemonkey, Tampermonkey, and Violentmonkey; its legacy
`GM_*` storage and download APIs are not the Quoid 4.8 contract.

The release notes list four ordinary RES fixes—Pastebin embeds, a random
subreddit link, gallery expandos, and `/null` navigation. They do not enumerate
the port's architectural losses. Its README gives four high-level differences:

- English only;
- no background page;
- GM storage instead of `browser.storage`; and
- GM XHR instead of extension cross-origin requests.

The latter three correspond directly to this converter's findings. English
only is a size choice made by that fork rather than an API limitation in this
converter.

## Functional comparison

| Area                               | Bespoke RES userscript                                                                         | This generic Quoid conversion                                                                                                        |
| ---------------------------------- | ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Background lifecycle               | RES is manually restructured into foreground code.                                             | A page-lifetime pseudo-background is available, but no persistent background page or service worker can be reproduced.               |
| Storage and XHR                    | Rewritten to legacy manager `GM_*` calls.                                                      | Adapted to Quoid's modern Promise-based `GM.*` storage and XHR methods.                                                              |
| Permissions, history, private mode | Several operations are hard-coded true/false or reduced to no-ops.                             | These gaps are reported as unsupported instead of being silently presented as equivalent.                                            |
| Tabs and windows                   | Tabs are reduced largely to `GM_openInTab`; real tab/window identity and events are absent.    | Current-tab queries and opening a tab are degraded; browser-wide tabs, windows, IDs, messaging, and events are reported unsupported. |
| Messaging and options              | RES-specific foreground and `BroadcastChannel` rewrites; settings are rendered inline.         | Page-lifetime messaging and sandboxed in-page options are generic but narrower than extension contexts.                              |
| Downloads                          | Uses `GM_download` or an anchor fallback.                                                      | Quoid 4.8 has no download GM API, so extension download behavior is unsupported.                                                     |
| Dynamic script loading             | The port retains a `loadScript` request path without a userscript handler for the DASH loader. | `scripting.executeScript` is reported unsupported rather than silently ignored.                                                      |
| Frames and CSS                     | Metadata emits `@noframes`, and primary CSS is inserted as a raw style.                        | Manifest `all_frames` is retained; top-frame CSS uses `GM.addStyle`, with a document-local child-frame fallback.                     |

The bespoke fork's source also contains app-specific OAuth and dynamic-script
paths that are not demonstrated by userscript browser tests. Its CI builds and
unit-tests the project but does not run the released userscript in a browser or
Safari.

## Major losses for converted RES

The official RES extension converts into a syntactically valid `.user.js`, but
the Quoid report correctly classifies it as blocked. Major unavailable or
non-equivalent areas include:

- persistent background/service-worker behavior and toolbar action state;
- browser downloads, history, identity/OAuth, permissions, and web request
  interception;
- dynamic extension scripting;
- real tab/window enumeration, identifiers, events, and tab messaging; and
- `unlimitedStorage` and a genuine extension origin.

This does not prove that every foreground RES module fails. Content code,
storage, XHR, packaged assets, matching, and portions of settings UI have
useful adapters. It does mean the generated artifact should not be advertised
as full RES, and the corpus result is intentionally a static conversion and
syntax test rather than a Reddit runtime pass.

The existing port is useful evidence that a functional RES subset can be
created with substantial RES-specific surgery. Its silent stubs are also why
this converter emits capability findings instead of claiming broad API parity.

## Primary sources

- [v5.24.8-userscript-2 release](https://github.com/alysson-souza/reddit-enhancement-suite-userscript-edition/releases/tag/v5.24.8-userscript-2)
- [Documented differences from the extension](https://github.com/alysson-souza/reddit-enhancement-suite-userscript-edition#differences-from-browser-extension)
- [Userscript target implementation commit](https://github.com/alysson-souza/reddit-enhancement-suite-userscript-edition/commit/108e2331a682d3687dea993908a58c5dd407c974)
- [Userscript environment adapter](https://github.com/alysson-souza/reddit-enhancement-suite-userscript-edition/blob/7c434bcca8c1d4d10203ca0ab13c8d2f2a7bb4d0/lib/environment/adapters/userscript.js)
- [Userscript metadata generator](https://github.com/alysson-souza/reddit-enhancement-suite-userscript-edition/blob/7c434bcca8c1d4d10203ca0ab13c8d2f2a7bb4d0/userscript/meta.js)
