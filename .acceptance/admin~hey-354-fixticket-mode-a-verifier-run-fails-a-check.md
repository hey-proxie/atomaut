# A verifier's evidence line is the record a check asks for on its ticket

A verifier run's brief now says that the board posts its evidence line on the ticket when the check closes, so it takes the figures a check asks for, writes them there and judges the check on them. The planner's brief and the migration pass's brief say that line is all a verifier run can put on a ticket.

Acceptance:

```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/after-merge/verify.test.ts src/ticket-mode/after-merge/plan-section.test.ts
```
