# HEY-675, step 3 of 4: the board acts on what triage found

With `tickets.triage.act` on, the board closes the notes with proof, files the rest grouped by cause and queues what serves the goal, within two daily ceilings. `filing_reopen` opens a closed note for 30 days.

Acceptance:

```bash
node --import ./src/test-host/test-host-setup.ts --test src/ticket-mode/triage/board/act.test.ts src/ticket-mode/triage/board/reopen.test.ts src/ticket-mode/triage/board/second-try.test.ts src/ticket-mode/triage/board/queue-own.test.ts src/ticket-mode/triage/board/ticket-text.test.ts src/ticket-mode/triage/board/sweep.test.ts src/ticket-mode/triage/board/setting.test.ts src/ticket-mode/queue-store/triage-runs.test.ts src/mcp/filing/filing-tools.test.ts
```
