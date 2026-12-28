A ticket blocked by another starts once that ticket's branch is pushed, also while its run is still live. With nothing pushed it stays blocked, and an unplanned one is planned meanwhile. Its worker opens a pull request only after the blocker's has merged.

Acceptance:
```bash
node --import ./src/test-host/test-host-setup.ts --test src/ticket-mode/partial-pulls/chained-step-stack.test.ts src/ticket-mode/pool/restacks/blocker-pulls-and-stacked-runs.test.ts src/ticket-mode/pool/restacks/ordered-runs-over-real-repos.e2e.test.ts src/ticket-mode/board-view/blocker-holds-and-stacking.test.ts src/ticket-mode/board-view/critical-path.test.ts src/ticket-mode/worker-files/pull-request-and-stack.test.ts src/ticket-mode/worker-files/planner-rules.test.ts
```
