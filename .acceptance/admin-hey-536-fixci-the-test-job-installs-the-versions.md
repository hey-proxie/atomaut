HEY-536: CI installs what the lock file names, so a dependency update needs no workflow edit.

Every job that installed packages by name runs `pnpm install --frozen-lockfile --ignore-scripts`. The `release-age` hold installs from the base's lock file. The toolchain moves to 0.19.

The block runs the test that refuses a version written in a workflow, the workflow tests that changed, and the copies compared with the toolchain.

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/packaging/ci-workflow src/packaging/release src/release-age src/test-titles src/packaging/slow-core src/packaging/bootstrap-copies
```
