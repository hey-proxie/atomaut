Nothing calls the old tick's leftovers, what shared a file with them still works, and a queued order says what will deliver it.

Acceptance:

```bash
set -euo pipefail
test ! -e src/wake/ci-class-and-spares/interrupted-work-recovery.ts
! grep -q 'work:tick' src/sessions/prompt-session-program.ts
pnpm exec rstest run --config scripts/rstest/rstest.config.ts \
  src/packaging/prompt-session/prompt-session-direct-record.test.ts src/ticks/work-tick-health.test.ts src/events/event-queue.test.ts \
  src/packaging/wake-orders/wake-row-named-instance.test.ts src/packaging/wake-session/wake-teardown-keyed-rows.test.ts \
  src/packaging/herdr-agents/herdr-agent-call-sites.test.ts src/worker-state/blocked-rows.test.ts src/work-gate/claim-stalled/pane-restart.test.ts
```
