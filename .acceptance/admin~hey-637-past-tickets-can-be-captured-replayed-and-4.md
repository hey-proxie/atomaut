`judgeBuilds` judges two builds of one task blind, checks first and twice with the order reversed, and `evals/sets/pilot.json` names 20 merged tickets as the pilot of `atomaut eval` (HEY-637, step 4 of 4). It also fixes two faults of `eval run` that failed every pnpm case. No live trial ran. The sandbox case is skipped where `bwrap` cannot make a sandbox.

Acceptance:

```bash
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/ticket-eval/judge src/ticket-eval/pilot.test.ts src/ticket-eval/run/run-recipe.e2e.test.ts
```
