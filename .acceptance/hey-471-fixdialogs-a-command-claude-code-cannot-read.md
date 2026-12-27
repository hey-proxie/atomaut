The board declines Claude Code's "can't be sure it read this command" prompt even when the command's heading has scrolled off the pane, leaves an unknown dialog that says it blocks itself until a minute after the time it names, and tells workers not to mix a long heredoc and `$( ... )` in one call (HEY-471).

Acceptance:

```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/pane-screen/safety-prompt-parse.test.ts src/ticket-mode/pane-screen/safety-prompt.test.ts src/ticket-mode/pane-screen/safety-prompt-notice.test.ts src/ticket-mode/pane-screen/pane-redact.test.ts src/ticket-mode/pool-resume/pool-decline-long-command.test.ts src/ticket-mode/pool-resume/pool-dialog-self-block.test.ts src/ticket-mode/pool-resume/pool-dialog-restart.test.ts src/ticket-mode/board-view/run-reason-declined.test.ts src/ticket-mode/brief-text/one-call-line.test.ts
```
