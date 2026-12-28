No promise chain is exempted from the lint. Work that runs beside the queue is held and freed through `src/lib/running-work.ts`, and the reviewer plugin, which may import only types from the core, gives the git work of each clone its turn.

Acceptance:

```bash
set -euo pipefail
! git grep -n 'eslint-disable.*unicorn/prefer-await' -- src plugins ui scripts
npx rstest run --config scripts/rstest/rstest.config.ts src/lib/running-work.test.ts src/ticket-mode/pool-start/pool-start-reads.test.ts src/ticket-mode/pool/rereviews/pool-look-one-at-a-time.test.ts src/agents/worker-stop-hook.e2e.test.ts src/messaging/selftest/selftest.test.ts plugins/atomic-reviewer/port/port-context.test.ts
```
