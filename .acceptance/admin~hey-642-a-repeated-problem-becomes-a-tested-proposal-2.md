`atomaut improve propose --problem --patch --hypothesis` tests a person's patch to the worker's brief on held-out cases and writes a proposal folder. Step 2 of 4 of HEY-642.

Acceptance:

```bash
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/improvements/propose.e2e.test.ts src/ticket-mode/improvements/candidate.e2e.test.ts src/ticket-mode/improvements/propose.test.ts src/ticket-mode/improvements/ledger.test.ts src/ticket-mode/improvements/candidate-repeat.e2e.test.ts src/ticket-mode/improvements/patch-check.test.ts src/ticket-mode/improvements/cases.test.ts src/ticket-mode/improvements/folders.test.ts src/ticket-mode/improvements/evaluator.test.ts src/ticket-mode/improvements/command.test.ts
```
