---
"agent-org": patch
---

The Chromium check in `doctor`, `onboard` and `ticket:capture` now looks where Playwright looks (HEY-177): `PLAYWRIGHT_BROWSERS_PATH=0` is `.local-browsers` inside the `playwright-core` package, `XDG_CACHE_HOME` is the Linux cache root, and the npm config spellings of the variable are read. A machine whose browsers sit in those places no longer reports a build missing.
