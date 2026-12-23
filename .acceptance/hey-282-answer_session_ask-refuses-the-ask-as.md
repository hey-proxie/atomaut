`needs_attention` gives each session-ask item its ask as a field (`ask`), names it in `act` when the run has more than one, and `answer_session_ask` accepts the ask copied from `ask` or from `reason`.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/mcp/session-ask-round-trip.test.ts src/ticket-mode/session-answers.test.ts src/mcp/needs-attention.test.ts src/mcp/action-tools.test.ts
```
