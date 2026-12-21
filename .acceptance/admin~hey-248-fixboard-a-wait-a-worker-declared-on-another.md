A queued run the board stopped for a wait its worker declared on another ticket (`stoppedForBlocker`) no longer stays held after a person removes the relation or adds a decision (HEY-248, step 1 of 3). `releaseWait` (`queue/queue-blocker-wait.ts`) moves the key into `stoppedForBlocker.released` and keeps the record, so the run resumes its own session and is not re-planned; the unlink route tells the board (`unlinked`), the tracker's own reads release a key they listed and then no longer list, and `followTicketTexts` releases every waited key when the ticket gains a decision the worker was not briefed with.

Acceptance:
```bash
node --import ./src/test-host-setup.ts --test src/ticket-mode/pool-wait-released.test.ts src/ticket-mode/queue/queue-blocker-wait.test.ts src/ticket-mode/tracker-write-route.test.ts src/ticket-mode/worker-files.test.ts
```

Mutation: make `releaseOnDecision` in `src/ticket-mode/pool-ticket-text.ts` return at once, and the decision test of `pool-wait-released.test.ts` fails; drop the `noteListedStops` call in `recordBlockers`, and its tracker-unlink test fails.

Consumer-declaration: none -- no host file key or contract changes.
