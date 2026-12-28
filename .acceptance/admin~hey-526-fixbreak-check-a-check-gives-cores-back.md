# HEY-526: a break check gives cores back between copies

An elastic lease that names a `--min-jobs` (break-check's own names 1) gives cores back to a round that waits for CPU and to an ask that has waited a minute, as its running copies end. The cores kept for short work are never given or grown into by an elastic lease, and `atomaut budget` says who gives back what.

Acceptance:

```bash
node --import ./src/test-host/test-host-setup.ts --test src/ticket-mode/jobserver/desk-called-back.test.ts src/ticket-mode/jobserver/called-back.test.ts src/ticket-mode/jobserver/waiting-starts.test.ts src/ticket-mode/jobserver/budget-command-called-back.test.ts src/break-check/held-cores.test.ts
```
