No promise chain is exempted from the lint, and work that runs beside the queue is held and freed in one shared way.

Acceptance:

```bash
set -euo pipefail
! git grep -n 'eslint-disable.*unicorn/prefer-await' -- src plugins ui scripts
npx rstest run --config scripts/rstest/rstest.config.ts src/lib/running-work.test.ts src/ticket-mode/pool-start/pool-start-reads.test.ts src/ticket-mode/pool/rereviews/pool-look-one-at-a-time.test.ts src/agents/worker-stop-hook.e2e.test.ts src/messaging/selftest/selftest.test.ts
```
