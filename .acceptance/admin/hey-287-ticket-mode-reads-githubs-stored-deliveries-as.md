On a host whose file declares `events.source: "webhook"`, ticket mode reads the receiver's stored deliveries by a cursor of its own and reads the named pull request at once; a closed delivery records the merge, a recorded merge stays recorded while the tracker lags, and the receiver keeps its queue bounded (HEY-287, step 1 of 4).

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/change-hints/ src/event-queue.test.ts src/event-receiver.test.ts src/tick-snapshot-events.test.ts src/ticket-mode/queue.test.ts src/ticket-mode/serve-ticket-only-host.test.ts
```

Mutation: make `stillMerged` in `queue-transitions.ts` return `{}` and the merge case in `change-hints.test.ts` fails; drop `startHintsBesideTimers` from `server.ts` and the HEY-287 case in `serve-ticket-only-host.test.ts` fails.

Consumer-declaration: none -- no host file key or contract changes. `events.source: "webhook"`, which a host already declares, now also has the ticket board read the receiver's queue.
