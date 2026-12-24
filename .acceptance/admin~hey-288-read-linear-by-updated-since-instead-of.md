The board asks the tracker which tickets changed since its last read, and reads the state and description of only those. Every 20 minutes, and at its start, it reads them all.

Acceptance:

```bash
node --import ./src/test-host-setup.ts --test src/ticket-mode/tracker-changes/changed-tickets.test.ts plugins/linear/linear.test.ts plugins/linear/conformance.test.ts src/plugins/fakes/tracker.test.ts
```
