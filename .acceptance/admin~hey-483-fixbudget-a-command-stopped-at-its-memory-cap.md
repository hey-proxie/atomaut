Every `budget run` that ends with exit code 137 says why, or what could not be read. A stop at the cap is told as one also when systemd kept no memory peak, by the rise of the parent slice's `oom` count, and answers 137 also when systemd's SIGTERM ended it first.

Acceptance:
```bash
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/jobserver/command-cap.test.ts src/ticket-mode/jobserver/budget-command-killed.test.ts src/ticket-mode/jobserver/budget-command.test.ts
```
