# HEY-177: browsersPath finds Playwright's browsers where Playwright looks

`browsersPath` now follows Playwright 1.65's resolution: `PLAYWRIGHT_BROWSERS_PATH`, then the two npm config spellings; `0` is `.local-browsers` inside the playwright-core package; otherwise the platform default, with `XDG_CACHE_HOME` (Linux) and `LOCALAPPDATA` (Windows) as cache roots.

Acceptance:

```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/lib/playwright-browsers-path.test.ts src/install/chromium.test.ts src/test-host.test.ts
```
