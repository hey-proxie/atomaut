The event receiver's port stays open over a restart: a `.socket` unit holds 127.0.0.1 and the declared port, the receiver takes the socket it is handed and drains on SIGTERM, the update hands the port over on a host that already runs the receiver, and the board asks GitHub to send a failed delivery again.

History: full

Acceptance:

```bash
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/event-receiver-restart.e2e.test.ts src/event-receiver.test.ts src/host-units/socket-handover.test.ts src/host-units/unit-removal.test.ts src/packaging/host-units-event-receiver.test.ts src/ticket-mode/change-hints/redelivery.test.ts src/event-tunnel.test.ts
```
