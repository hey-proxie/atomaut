`atomaut guidance interview` and `atomaut guidance check` write and check a repository's `.atomaut/`, and onboard offers the interview at a terminal, default No (step 2 of 3 of HEY-638).

Acceptance:

```bash
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/guidance/interview.test.ts src/ticket-mode/guidance/check.test.ts src/install/onboard/guidance-offer.test.ts src/ticket-mode/guidance/guidance.test.ts src/ticket-mode/guidance/guidance-briefs.test.ts
node_modules/.bin/eslint src/ticket-mode/guidance src/install/onboard
```
