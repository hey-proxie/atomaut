`check:changed` selects the tests that read or list a changed data file: those that list a named folder holding it, those that import a module naming an `evals/` or `journeys/` folder above it, and the whole suite for a file there that neither accounts for (HEY-662).

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/packaging/check-changed/check-changed-data-files.test.ts src/packaging/check-changed/check-changed-tree-wrappers.test.ts src/packaging/check-changed/check-changed-pages.test.ts
```
