A run whose agent turns waiting while its pane gives no dialog logs one `ticket:serve` line, once per waiting episode: either that herdr refused the pane read (with its reason), or that the board found no dialog, with the pane's last lines redacted. A pane showing a dialog the board reads logs no such line, and the needs-you event is raised as before.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/pool-blocked-read.test.ts src/ticket-mode/herdr-async-sites.test.ts
```

Mutation: make `readPane` return `{ read: "shown", pane: "", prompt: null }` from its `catch`, and "a failed read is logged with herdr's refusal" fails.

Consumer-declaration: none -- no host file key or contract changes; one log line and an internal reader's return type.
