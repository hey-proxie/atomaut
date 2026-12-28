A plan step's pull request is checked against that step's own paths, as its reviewer judges it, so a file of another step with no `Outside-Region:` line holds the reviewer back and is named to the worker (HEY-527).

Acceptance:
```bash
A11Y_RSTEST_FULL_REPORT=1 npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/paperwork/gate.test.ts src/ticket-mode/paperwork/misses.test.ts src/ticket-mode/plan-claims/step-region.test.ts src/ticket-mode/pull-opening/pr-open-ticket.test.ts src/ticket-mode/pull-opening/pr-open-ticket-ticket-reads.test.ts src/ticket-mode/worker-files/planner-rules.test.ts src/ticket-mode/worker-files/pull-request-and-stack.test.ts src/install/host/house-notes.test.ts
```
