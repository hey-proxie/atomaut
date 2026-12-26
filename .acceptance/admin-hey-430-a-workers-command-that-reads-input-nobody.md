A worker's and a Claude reviewer's shell command starts with its standard input closed to `/dev/null`, so a command that reads input nobody gives ends at once (HEY-430).

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/worker-files/closed-input.e2e.test.ts src/ticket-mode/worker-files/closed-input-engine.e2e.test.ts src/ticket-mode/worker-files/settings-and-flags.test.ts src/ticket-mode/reviewer-gate/claude-reviewer-shell.e2e.test.ts src/ticket-mode/hook plugins/linear/hook.test.ts
```
