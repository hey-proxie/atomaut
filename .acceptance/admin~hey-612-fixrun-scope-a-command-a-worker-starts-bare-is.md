A worker's bare commands (those not started with `atomaut budget run`) are held to 4 GiB, together, in a `commands` group of the run's scope, beside an `agent` group with no limit, so the kernel kills a command and never the agent. A reviewer's scope gets no groups.

The first block runs anywhere. `commands-limit.host.e2e.test.ts` makes real systemd scopes: it runs in CI's `services` host group, and on a Linux host with a user bus as `ATOMAUT_HOST_TESTS=1 node --import ./src/test-host/test-host-setup.ts --test src/ticket-mode/run-scope/commands-limit.host.e2e.test.ts`.

Acceptance:
```bash
set -euo pipefail
npx tsc --noEmit -p .
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/run-scope/scope.test.ts src/ticket-mode/run-scope/commands-limit.test.ts src/ticket-mode/worker-files/commands-group.e2e.test.ts src/ticket-mode/host-pressure/lease-trees.test.ts
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/run-scope/live.test.ts src/ticket-mode/run-scope/end-left-scopes.test.ts src/ticket-mode/brief-text/brief-common-shell.test.ts src/ticket-mode/jobserver/service.test.ts
```
