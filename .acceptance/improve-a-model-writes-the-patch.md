`tickets.improvements` turns on a model-written patch for `atomaut improve propose`, with its limits and kill switch. Step 3 of 4 of HEY-642.

Acceptance:

```bash
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/improvements/author.test.ts src/ticket-mode/improvements/switch.test.ts src/ticket-mode/improvements/candidate-insert.e2e.test.ts src/ticket-mode/improvements/candidate.e2e.test.ts src/ticket-mode/improvements/propose.test.ts src/ticket-mode/improvements/command.test.ts src/ticket-mode/improvements/ledger.test.ts src/ticket-mode/settings/settings.test.ts src/ticket-mode/config-schema/config-schema.test.ts
```
