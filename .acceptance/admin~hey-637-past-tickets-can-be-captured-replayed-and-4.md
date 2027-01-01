`judgeBuilds` judges two builds of one task blind, checks first and twice with the order reversed, and `evals/sets/pilot.json` names 20 merged tickets as the pilot of `atomaut eval` (HEY-637, step 4 of 4). No live trial ran.

Acceptance:

```bash
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/ticket-eval/judge src/ticket-eval/pilot.test.ts
```
