`atomaut improve rank` ranks the problems that repeat (a reviewer's send-back reason or a daily lesson) by tickets times impact, and `atomaut improve list` shows the attempts on the ledger. Both only read. Step 1 of 4 of HEY-642.

Acceptance:

```bash
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/improvements/rank.test.ts src/ticket-mode/improvements/ledger.test.ts src/ticket-mode/improvements/command.test.ts src/ticket-mode/improvements/text.test.ts src/ticket-mode/published-defaults/readme-pages.test.ts
```
