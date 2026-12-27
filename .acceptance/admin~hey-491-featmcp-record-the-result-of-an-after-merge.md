`atomaut mcp` has `record_check`, which records the result of an After-merge check a person ran through the board's close route. The route refuses a person's close of a check that is not a person's, `needs_attention` and `check_in` name the call on each check that waits on a person, and the verifier's brief, the capability ticket and the session-ask rule name it.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/mcp/tickets/record-check-tool.test.ts src/ticket-mode/after-merge/person-close.test.ts src/ticket-mode/after-merge/route.test.ts src/mcp/attention/person-checks.test.ts src/mcp/check-in/person-checks.test.ts src/mcp/server.test.ts src/ticket-mode/after-merge/verify.test.ts src/ticket-mode/after-merge/capability.test.ts src/ticket-mode/decisions/escalation.test.ts
```
