An accepted project decision answers a repeated question before a run is parked, and a person's answer is proposed as a decision that an owner accepts or rejects (step 3 of 3 of HEY-638).

Acceptance:

```bash
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/guidance/repeated-question.test.ts src/ticket-mode/guidance/proposals.test.ts src/ticket-mode/guidance/decision-answers.e2e.test.ts src/ticket-mode/guidance/decision-parks.e2e.test.ts src/ticket-mode/guidance/decision-unguided.e2e.test.ts src/ticket-mode/guidance/guidance-briefs.test.ts
node_modules/.bin/eslint src/ticket-mode/guidance src/ticket-mode/pool-settle src/ticket-mode/pool/pool-proposal.ts
```
