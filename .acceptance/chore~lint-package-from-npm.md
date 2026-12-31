`@hey-proxie/clean-code-lint` comes from npm at 0.1.0, pinned to that exact version as the other lint tools are, and the tarball in `vendor/` is gone. The code of the package is the same: only its version number differs. The `release-age` job restores `vendor/` only from a base that has one. No program changes.

Acceptance:

```bash
set -euo pipefail
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/packaging/ci-workflow/ci-lint-job.test.ts src/release-age/ci-job.test.ts src/release-age/ci-job-script.e2e.test.ts src/packaging/ratchets/lint-rules-to-adopt.test.ts src/packaging/ratchets/import-circles-refused.test.ts
```
