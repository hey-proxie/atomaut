An outage of GitHub is one warning when the breaker opens, one line at its end, and one error only when it lasts 10 minutes. A refused read that is tried again is not an error; a write, a run or a request that ended without its result stays one (HEY-503).

Acceptance:
```bash
node --import ./src/test-host/test-host-setup.ts --test src/ticket-mode/outside-calls/outage-lines.test.ts src/ticket-mode/outside-calls/outage-wiring.test.ts src/ticket-mode/repeated-reads/outage.test.ts src/ticket-mode/pool/pool-state-log.test.ts plugins/github/event-operations-async.test.ts src/ticket-mode/outside-calls/outside-client.test.ts
```
