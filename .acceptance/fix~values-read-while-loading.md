`plan-attach.ts` can load before `parked-plans.ts`, which failed before, and `close-rows-for-merged-pr.ts` looks `moveProjectStatus` up when it calls it and not while it loads.

Acceptance:

```bash
set -euo pipefail
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/pool-settle/plan-attach-loads-first.test.ts src/packaging/acceptance-commands/closure-requirements.test.ts
npx tsc --noEmit -p tsconfig.json
```
