The unit tests of the release dry run, the toolchain copies, the changelog, the warm caches, the blocking-call list, the trunk revert guard and the acceptance runner start no program. Their real runs are in `*.e2e.test.ts` files, and the test of CI's title script, which is a shell script, is wholly such a file now. The product asks git and bash what it asked before, through parameters a test can answer: `pull-request-changed-files.ts`, `acceptance-command-runner.ts`, `trunk-revert-guard.ts`, `built-in-checkout.ts` and `scripts/warm-caches.ts`. `sandbox-repeat.yml` names the renamed end-to-end file.

Acceptance:
```bash
set -euo pipefail
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/packaging/release-dry-run src/packaging/bootstrap-copies src/packaging/changelog-from src/packaging/check-changed-warm src/packaging/blocking-calls src/packaging/trunk-revert src/packaging/region-paths src/packaging/acceptance-commands/mutation src/acceptance-keyed src/acceptance-runs src/test-titles src/packaging/spawn-limits-ratchet.test.ts src/packaging/test-spawns-ratchet.test.ts
```
