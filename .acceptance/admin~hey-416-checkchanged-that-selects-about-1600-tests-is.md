Under a worker command's `memory.max`, `check:changed` holds less at once: the tests start once typecheck has ended, only as many rstest workers start as the cap holds, and ESLint lints in one process. A run during which a file changed writes no stamp. Measured to end inside the cap: a change that selects 2006 test files (5.7 GiB), one that selects 473 (4 GiB), and a cold lint of the whole tree run alone (4 GiB). A run that falls back to the whole suite was not measured.

Acceptance:

```bash
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/packaging/check-changed-stages src/packaging/check-changed-workers.test.ts src/lib/check-stamp
```
