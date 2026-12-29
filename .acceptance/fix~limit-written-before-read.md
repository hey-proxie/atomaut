# The test of the board's CPU limits reads the call once it is written

Acceptance:

```bash
node --import ./src/test-host/test-host-setup.ts --test src/ticket-mode/cpu-limits/wiring.e2e.test.ts
```
