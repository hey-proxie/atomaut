HEY-56: the board asks the arm bot to arm a finished run's pull request that has been approved and green for 15 minutes with auto-merge off and out of the merge queue, once for each head, and the `approved-unqueued` wait counts from that ask.

No ask is made while the pull request has been unarmed for 15 minutes or less (time it spent armed does not count), where the repository's merge flow was never read, or where GitHub refused its stack merge.

The block runs typecheck, then the new pool and state-machine cases, the detector's, and the merge queue's existing ones (the removals are answered as before).

On the base, `pool-merge-queue-unarmed.test.ts` makes no ask and the signal fires at minute 31.

Acceptance:
```bash
npm run typecheck
node --import ./src/test-host-setup.ts --test src/ticket-mode/pool-merge-queue-unarmed.test.ts src/ticket-mode/pr-state-machine-unarmed.test.ts src/ticket-mode/unrouted-waits/detect.test.ts src/ticket-mode/pool-merge-queue.test.ts src/ticket-mode/pool-merge-queue-named-again.test.ts src/ticket-mode/pr-state-machine-queue.test.ts src/ticket-mode/pr-state-machine.test.ts
```
