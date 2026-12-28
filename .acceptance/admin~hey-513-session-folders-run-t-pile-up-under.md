The board's pass only sets ended run folders aside (at most 5), and one loop per pool empties them in batches of 200, resting between batches and waiting while the disk is pressed, so the pile under the private temp base no longer outgrows the clean-up. A session started again under its label has its folders made young before herdr is asked for its workspace (HEY-513).

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/run-environment/set-aside-emptier.test.ts src/ticket-mode/run-environment/run-isolation.test.ts src/ticket-mode/run-environment/legacy-temporary.test.ts src/agents/herdr-agents.test.ts
```
