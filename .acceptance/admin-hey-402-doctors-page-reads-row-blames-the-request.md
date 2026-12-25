# HEY-402: doctor's page reads row judges the board's own time

The `page reads` row judges each route by the time the board itself spent, and gives the wait on Linear apart. A slow Linear with the request thread free passes and is said to be slow. A route that holds the request thread fails.

Acceptance:

```bash
node --import ./src/test-host/test-host-setup.ts --test src/ticket-mode/outside-calls/tracker-wait.test.ts src/install/doctor/doctor-loop.test.ts src/ticket-mode/instance-health/loop-minutes.test.ts
```
