A renamed repository goes on being reviewed: a repository is known by its clone's origin, whatever key lists it in `clones`. A reviewer that cannot start is on the card from 10 minutes and in Needs you at 10 or 60. `clones` is read again while the board runs, and doctor warns when `project.json` still declares a clone's old name.

What the last reviewer changed in its review tree is thrown away before the next start.

Acceptance:

```bash
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/reviewer-gate/review-tree-discard.e2e.test.ts plugins/atomic-reviewer/port/cloned-repository.test.ts plugins/atomic-reviewer/port/renamed-repository.test.ts plugins/atomic-reviewer/start-refusal-words.test.ts src/install/doctor/rows/clone-rows.test.ts src/project/declared-clone.test.ts src/ticket-mode/host-clones/host-clones.test.ts src/ticket-mode/instance-health/loop-minutes.test.ts src/ticket-mode/pool-base-merge/pool-base-merge/renamed-conflict.test.ts src/ticket-mode/review-command.test.ts src/ticket-mode/review-rounds/standing-refusal.test.ts src/ticket-mode/reviewer-port/reviewer-port/clone-repositories.test.ts
```
