The board's `log` writes one journal line for one message, with its line breaks joined. The held-back paperwork note states ` level=info`. herdr's `agent_not_idle` refusal of a pane read is written as ` level=info`. The same code for any other herdr command, and every other herdr error, is written as before. A line of a message of several that holds a secret is withheld, and `board_log` shows 600 characters of a line.

Acceptance:
```bash
node --import ./src/test-host/test-host-setup.ts --test src/ticket-mode/pool/pool-state-log.test.ts src/herdr-agents/herdr-runner.test.ts src/ticket-mode/paperwork/gate.test.ts src/ticket-mode/pool-resume/pool-dialog-restart.test.ts src/ticket-mode/pool/pool-reviewer-dialog.test.ts src/mcp/log-tools.test.ts
```

Mutation: make `journalEntry` (`journal-entry.ts`) return the message as it is, and the tests of `pool-state-log.test.ts` fail.
