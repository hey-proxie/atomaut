# The helper's new words were tried and dropped (HEY-678, step 5)

The trial of the helper that reads a worker's diff is in `scripts/trials/review-trial/`, and its figures in `docs/continuous-improvement/HEY-678.md`. The new words found fewer faults, so the worker's brief is unchanged. The trial calls the model, so this block checks what it can without: both runners load, every planted fault names one file, and the brief still has its words.

Acceptance:

```bash
node --input-type=module -e 'await import("./scripts/trials/review-trial/run-trial.ts"); await import("./scripts/trials/review-trial/run-helper-trial.ts")'
node -e 'const f = require("./scripts/trials/review-trial/helper-faults.json"); if (f.length !== 15 || f.some(({ path, expect }) => path !== expect.file)) process.exit(1)'
grep -c "Then start a subagent that has not seen your reasoning, give it your diff and its base" src/ticket-mode/worker-files/work-brief.ts
git diff --exit-code origin/main...HEAD -- src instruction-enforcement.json
```
