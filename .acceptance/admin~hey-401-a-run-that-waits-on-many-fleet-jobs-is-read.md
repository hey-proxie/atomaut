The board reads the fleet jobs that runs wait on at most 3 at a time, over all runs, shares a pending read between them, and tries a dropped connection once more before an item reads as unreadable. `waitingOn` takes up to 40 events, so the 32 jobs of one comparison fit (HEY-401).

Acceptance:
```bash
set -euo pipefail
node --import ./src/test-host/test-host-setup.ts --test src/ticket-mode/wait-on/fleet-reads.test.ts src/ticket-mode/pool/pool-wait-many-jobs.test.ts src/ticket-mode/wait-on/wait-parse.test.ts
```
