A CPU limit that cannot be written because the scope has ended is not a refusal: nothing is logged, and whether a refusal was said stays as it was. `CpuLimits` asks the user manager for the scope's load state after a failed write.

Acceptance:
```bash
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/cpu-limits/apply.test.ts src/ticket-mode/run-scope/live.test.ts
```
