The board's log line that says what came of asking for the review of a followed pull request ends with `level=info`, also when no reviewer was started because the host has no room yet.

Acceptance:

```bash
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/followed-pulls/following.test.ts
```
