The after-merge, reviewer-gate, worktree and claim-stalled unit tests start no program; the cases that need real git, pnpm or a shell are in `*.e2e.test.ts` files of at most 50 starts each (HEY-437).

Acceptance:
```bash
ATOMAUT_SPAWN_LIMIT=1 npx rstest run --config scripts/rstest/rstest.config.ts src/work-gate/claim-stalled/clean-tree.test.ts src/work-gate/claim-stalled/clean-tree.e2e.test.ts src/work-gate/claim-stalled/pane-restart.test.ts src/work-gate/claim-stalled/pane-restart.e2e.test.ts src/ticket-mode/generated-files/read.test.ts src/ticket-mode/generated-files/read.e2e.test.ts src/ticket-mode/worktree-ready/install.test.ts src/ticket-mode/worktree-ready/install.e2e.test.ts src/ticket-mode/after-merge/sweep.test.ts src/ticket-mode/after-merge/installed.test.ts src/ticket-mode/reliability/sweep.test.ts src/ticket-mode/reviewer-gate/own-packages.test.ts src/ticket-mode/reviewer-gate/own-packages.e2e.test.ts src/ticket-mode/reviewer-gate/review-dependency-shape.test.ts src/ticket-mode/reviewer-gate/reviewer-start-async.test.ts src/ticket-mode/reviewer-gate/reviewer-start-async.e2e.test.ts
npx rstest run --config scripts/rstest/rstest.config.ts src/packaging/ratchets/spawn-limits-ratchet.test.ts src/packaging/ratchets/test-spawns-ratchet.test.ts
```
