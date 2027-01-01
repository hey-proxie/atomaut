The board starts a triage run of its held findings by itself and only records it: off when `tickets.triage` is absent, no goal no run, one run at a time, none while starts are held back, and nothing filed, closed or queued.

Acceptance:
```bash
node --import ./src/test-host/test-host-setup.ts --test src/ticket-mode/triage/*.test.ts src/ticket-mode/queue-store/triage-runs.test.ts src/ticket-mode/settings/triage-settings.test.ts
```
