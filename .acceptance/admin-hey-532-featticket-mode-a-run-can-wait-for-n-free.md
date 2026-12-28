# HEY-532: a run can wait for N free boxes, or a named box

`waitingOn` takes `{ "fleetBoxes": <n> }` or `{ "fleetBoxes": ["<box>"] }`. It is over when that many working boxes, or those ones, hold no lease but `read` and are on no other ticket's trial, as `fleet lease list --json` prints them. A woken run is given boxes that no other run is given for 10 minutes. `{ "fleet": "free" }` is unchanged.

Acceptance:

```bash
node --import ./src/test-host/test-host-setup.ts --test src/ticket-mode/pool/waits/pool-wait-boxes.test.ts src/ticket-mode/wait-on/box-wait.test.ts src/ticket-mode/wait-on/wait-parse.test.ts src/ticket-mode/wait-on/wait-text.test.ts src/ticket-mode/wait-on/wait-read.test.ts src/ticket-mode/pool/waits/pool-wait-lease.test.ts src/ticket-mode/worker-files/outcome-and-wait-rules.test.ts src/ticket-mode/hook/working-stops.test.ts src/ticket-mode/wait-on/wait-note.test.ts src/ticket-mode/after-merge/observe.test.ts
```
