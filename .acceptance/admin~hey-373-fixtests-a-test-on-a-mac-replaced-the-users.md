A test run no longer changes a real service. On 2026-12-24 a test on a Mac replaced the user's own listener job with one from its temporary home.

- `src/plugins/service-manager-under-tests.ts` is the rule: in a test run a service manager call runs only when it reaches a stand-in, names units the test listed as its own, or is a read that names no shipped unit.
- `realExec`, `runWithin` and each module that changes a service with a spawn of its own ask it first. `src/monitoring/install.ts` is step 2.
- The test that did the damage states its platform and runs `start listener` in process, where asking a service manager fails it.

Acceptance:
```bash
set -euo pipefail
npx eslint src/plugins src/install/service src/packaging/service-manager-callers.test.ts
npx rstest run --config scripts/rstest/rstest.config.ts src/plugins/service-manager-under-tests.test.ts src/plugins/real-seams.test.ts src/install/service/service-manager-guard.test.ts src/packaging/service-manager-callers.test.ts src/install/host/ticket-only-host-commands.test.ts
```
