Background work the transcript shows as live, but that a Claude process launched before the pane's current Claude process started, is over (HEY-182). `liveBackgroundWork(transcript, startedAt)` skips it, `transcriptBackground` asks the pane's process start (`paneClaudeStart`, read from `/proc`) only when the transcript shows live work, and the idle watch then resumes the run after `IDLE_RESUME_MS` instead of waiting for the `working` deadline. A start time that cannot be read changes nothing.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/background-work.test.ts src/ticket-mode/claude-process-start.test.ts src/ticket-mode/transcript-background.test.ts src/ticket-mode/pool-dead-background.test.ts
```

Mutation: make `ofEarlierProcess` in `liveIn` (`background-work.ts`) always return false, and the HEY-182 tests of those four files fail.

Consumer-declaration: none -- no host file key or contract changes.
