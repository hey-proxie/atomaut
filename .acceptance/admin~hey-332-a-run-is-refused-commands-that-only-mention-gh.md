# HEY-332: a command that only mentions the ready call or a board file is let through

The ticket hook judges the call that marks a pull request ready on the calls a command makes, and refuses a board file only where a command may write it.

Acceptance:

```bash
node --import ./src/test-host-setup.ts --test src/ticket-mode/board-file-writes.test.ts src/ticket-mode/hook-mentions.test.ts src/ticket-mode/hook.test.ts src/ticket-mode/hook-filings-route.test.ts
```
