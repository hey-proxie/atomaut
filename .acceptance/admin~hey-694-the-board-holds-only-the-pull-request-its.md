# HEY-694, step 2 of 2: a label beside `hold:board` says why

A pull request the board holds carries one more label that says why, changed when the reason changes and taken off with the hold. `hold:board` still does the holding.

Acceptance:

```bash
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/merge-holds/reason.test.ts src/ticket-mode/merge-holds/reason-labels.test.ts plugins/github/merge-flow/merge-queue/reason-label.test.ts plugins/github/conformance.test.ts src/plugins/fakes/code-host.test.ts src/ticket-mode/merge-holds/person.test.ts src/ticket-mode/merge-holds/by-hand.test.ts src/ticket-mode/merge-holds/on-purpose.test.ts src/packaging/auto-arm/auto-arm-workflow-honours-hold.e2e.test.ts
```
