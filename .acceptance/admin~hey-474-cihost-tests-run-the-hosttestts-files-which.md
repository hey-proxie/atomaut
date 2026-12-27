CI runs the `*.host.test.ts` files: a pull request runs those its change reaches (job `host-tests`, which `gate` needs), and `host-tests.yml` runs all of them each night. A skipped test or a unit, container or journal error left behind fails the run.

Acceptance:
```bash
set -euo pipefail
A11Y_RSTEST_FULL_REPORT=1 npx rstest run --config scripts/rstest/rstest.config.ts src/packaging/host-tests src/packaging/ci-workflow/ci-changeset-on-push src/monitoring/silence-rule.test.ts
```
