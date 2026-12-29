A filled ticket gives way only for what it would take from a person's ticket (cores or memory that ticket waits for, a place it could take now, or a box), from one reading of the queue per pass. The fleet's leases are no longer read for a start.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/filled-tickets/give-way.test.ts src/ticket-mode/filled-tickets/box-ask.test.ts src/ticket-mode/host-pressure/pool-fit.test.ts src/ticket-mode/pool/waits/pool-wait-boxes.test.ts
```

Consumer-declaration: none -- no host file key or contract changes.
