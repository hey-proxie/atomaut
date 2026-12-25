Reviews go on when Codex's limit is spent (HEY-397, step 1 of 2). With `tickets.providers.reviewer.fallbackEngine` set to `"claude"`, a review starts on Claude Code while a window of Codex's limit is over 97% used and not reset, and a reviewer cut off by a limit message is replaced once, with no continue. It returns to Codex at the reset. The Claude reviewer's shell commands run in `bwrap`. Without the setting the start is refused with the reset time. The end-to-end test of the sandbox script skips its two sandbox cases where `bwrap` cannot make a sandbox.

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts plugins/atomic-reviewer/limits plugins/atomic-reviewer/engine plugins/atomic-reviewer/port/engine-start.test.ts plugins/atomic-reviewer/progress.test.ts plugins/atomic-reviewer/checks.test.ts src/ticket-mode/reviewer-stall/limit-stop.test.ts src/ticket-mode/reviewer-gate/claude-reviewer
```
