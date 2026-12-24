A change of a ticket's Decisions that the board could start no round for is listed as `round-not-done` once one of the run's pull requests merges. The run log records it as `decision-held`, and the Timeline words it.

Acceptance:
```bash
set -euo pipefail
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/dropped-rounds src/ticket-mode/pool-decisions-change.test.ts
pnpm ui:build
pnpm --dir ui exec rstest run src/run-detail/run-detail-timeline.test.tsx
npm run typecheck
```
