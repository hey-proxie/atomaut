# Acceptance: free cores go to running commands while an ask waits for memory

Acceptance:

```bash
node --import ./src/test-host/test-host-setup.ts --test --test-name-pattern "an ask short of memory is not told to the limits" src/ticket-mode/jobserver/service.test.ts
node --import ./src/test-host/test-host-setup.ts --test src/ticket-mode/cpu-limits/limits.test.ts
```
