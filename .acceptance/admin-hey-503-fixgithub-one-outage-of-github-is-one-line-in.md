An outage of GitHub is one warning when the breaker opens, one line at its end, and one error only when it lasts 10 minutes. A read the breaker refused is not an error; a write that was not made, a failed run or tracker write, and a failed `POST` to the board stay errors (HEY-503).

Acceptance:
```bash
node --import ./src/test-host/test-host-setup.ts --test src/ticket-mode/outside-calls/outage-lines.test.ts src/ticket-mode/outside-calls/outage-wiring.test.ts src/ticket-mode/repeated-reads/outage.test.ts src/ticket-mode/pool/pool-state-log.test.ts plugins/github/event-operations-async.test.ts src/ticket-mode/outside-calls/outside-client.test.ts
```
