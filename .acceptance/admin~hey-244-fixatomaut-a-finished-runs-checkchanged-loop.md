HEY-244: a slot run that is sent SIGINT, SIGTERM or SIGHUP ends its command and everything the command started, frees the slot and settles with a status that is not 0; a run still waiting starts no command. The board's minute pass stops the run scopes a finished run left (a run's own scope with no open pane's shell in it, and a `budget run` command's scope of an earlier run), and stops nothing when it cannot read the panes. The suite-slot ceiling test kills every process of its scratch slot directories in teardown. A wait for a slot over 30 minutes raises one `long-wait` item for each run that holds a slot, keyed to the holder and saying whether it is finished, running or parked.

On the base, the signal case (`suite-slot-signal.test.ts`) fails: the grandchildren and the child that ignores SIGTERM stay running after the wrapper's SIGTERM.

Acceptance:
```bash
npm run typecheck && npm run lint
node --import ./src/test-host-setup.ts --test src/packaging/suite-slot-signal.test.ts src/packaging/suite-slots.test.ts src/packaging/suite-slot-ceiling.test.ts src/packaging/suite-slot-waiting.test.ts src/ticket-mode/run-scope/end-left-scopes.test.ts src/ticket-mode/suite-slot-waits/sweep.test.ts
```

Mutation: remove the `signalEach(tree, signal, write)` call of `endOnSignal` in `src/suite-slots.ts`, and the signal case fails on "the whole tree to be gone".

Consumer-declaration: none -- no host file key or contract changes.
