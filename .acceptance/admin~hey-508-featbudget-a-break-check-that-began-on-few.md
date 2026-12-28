# HEY-508: a break check that began on few cores takes more when they come free

`break-check` takes an elastic lease and asks for its cores again before each copy. The copy's CPU quota follows.

Acceptance:

```bash
node --import ./src/test-host/test-host-setup.ts --test src/break-check/break-check-grows.e2e.test.ts
node --import ./src/test-host/test-host-setup.ts --test src/break-check/held-cores.test.ts
node --import ./src/test-host/test-host-setup.ts --test src/ticket-mode/jobserver/desk-elastic.test.ts
node --import ./src/test-host/test-host-setup.ts --test src/break-check/runner.test.ts src/break-check/trials.test.ts src/break-check/share.test.ts
```
