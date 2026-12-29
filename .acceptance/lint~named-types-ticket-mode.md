Ticket mode holds no `any`, and what the chairman said in a chat has a type (`AcceptedMessage` or `AcceptedPress`) from the one check that accepts it. Nothing behaves differently: a conclusion that is missing is still read as none, a reviewer memory file is accepted or refused by the same conditions, and session lines are typed as they are parsed, with every field optional and no new check. A few types outside ticket mode are exact because it shares them: `src/ci/newest-check-run`, `src/trace/store` and `src/run-eval/worker`. No test is removed or renamed.

Acceptance:

```bash
set -euo pipefail
node scripts/lint.ts
node_modules/.bin/tsc --noEmit -p tsconfig.json
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/server.test.ts src/packaging/pr-state/newest-check-run.test.ts src/ticket-mode/reviewer-gate/verdict-orders.test.ts src/trace/pricing/codex-turns.test.ts src/messaging/converse/forwarding.test.ts src/messaging/answers/spoken-persona.test.ts
```
