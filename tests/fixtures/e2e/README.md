# Browser-engine manager emulation fixture

These fixtures test converted userscript behavior in local Playwright browser
engines. The small async `GM` implementation emulates only the storage methods
used by this fixture. It is **not** Quoid/Userscripts itself, and Playwright's
WebKit build is **not** a substitute for testing the real userscript in Safari.

Playwright evaluates init scripts before the document has an `<html>` element.
The emulator therefore creates the converted function immediately and invokes
it on the first document-root mutation, approximating a manager's
`document-start` injection point while keeping execution outside page CSP.
