`atomaut improve publish <id>` opens a qualified proposal as one draft pull request, and an offline walkthrough shows the chain on made-up data. Step 4 of 4 of HEY-642.

Acceptance:

```bash
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/improvements/publish/publish.e2e.test.ts src/ticket-mode/improvements/publish/publish-tree.e2e.test.ts src/ticket-mode/improvements/publish/publish-stale.e2e.test.ts src/ticket-mode/improvements/publish/publish-origin.e2e.test.ts src/ticket-mode/improvements/publish/publish.test.ts src/ticket-mode/improvements/command.test.ts src/ticket-mode/improvements/propose.test.ts
```
