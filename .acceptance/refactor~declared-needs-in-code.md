No program reads a comment to learn what a test needs. The acceptance check still refuses a test that asks about its checkout's history when the job has none, and the slow-core check still leaves the listed files' endings on time.

Acceptance:

```bash
set -euo pipefail
npx rstest run --config scripts/rstest/rstest.config.ts src/packaging/acceptance-commands src/packaging/acceptance/acceptance-exit-code.test.ts src/packaging/slow-core src/packaging/ratchets/comments-as-data-refused.test.ts
npx rstest run --config scripts/rstest/rstest.config.ts src/event-tunnel.test.ts src/gh/app-role-silent.test.ts src/host-units/unit-asks.test.ts src/host-units/unit-node.test.ts src/host-units/unit-removal.test.ts src/install/host/host-install.test.ts src/packaging/gh-wrapper/gh-wrapper-guard.test.ts
! git grep -nE '^// (requires|writes|slow-core): ' -- src plugins scripts
! git grep -n 'ai-no-inline-comments' -- src plugins scripts
```
