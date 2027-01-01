`atomaut eval compare` judges the runs of two versions of atomaut by a plan written first, and `atomaut eval demo` shows the rule offline on simulated runs with an improvement, a regression, a tie, a timeout and a missing revision (HEY-637, step 1 of 4). Neither calls a model, the tracker or the code host.

Acceptance:

```bash
set -euo pipefail
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/ticket-eval/compare-results.test.ts src/ticket-eval/plan.test.ts src/ticket-eval/demo.test.ts src/ticket-eval/report.test.ts src/ticket-eval/command.e2e.test.ts
node src/bin.ts eval demo
```
