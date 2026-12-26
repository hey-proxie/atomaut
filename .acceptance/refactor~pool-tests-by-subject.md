The tests of `src/ticket-mode/pool` that are named after none of its modules are in twelve folders inside it, named after what they are about, and so are its stand-ins and fixtures but `pool-fixture.ts`. No test title is gone.

Acceptance:
```bash
set -euo pipefail
for f in src/ticket-mode/pool/{fixtures,reviewers,rereviews,decisions,restacks,waits,blockers,idle-runs,terminals,checks,plans,tickets}; do [ "$(ls "$f" | grep -vc '\.types\.ts$')" -le 20 ]; done
npx tsc --noEmit -p .
A11Y_RSTEST_FULL_REPORT=1 npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/pool/tickets/batch-runs-and-outcome-watch.test.ts src/ticket-mode/pool/fixtures/git-stand-in.test.ts src/ticket-mode/herdr-async-sites.test.ts src/ticket-mode/pool/restacks/pool-restack.test.ts
```
