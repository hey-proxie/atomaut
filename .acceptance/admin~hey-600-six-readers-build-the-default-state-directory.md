On a host that declares a `stateDir`, the messaging ledger, the chairman queue, the messaging plugin's files and the voiceprint are kept in it, an update moves what an earlier release left in the default folder, and the guard of a test run also refuses the declared folder. A host that declares none sees no change.

The block runs the real queue program (`chairman:queue list`) in a temporary home whose host file declares a `stateDir`: the ask laid in the declared folder is listed, and the one laid only in the default folder is not.

Acceptance:
```bash
node --import ./src/test-host/test-host-setup.ts --test src/messaging/session-queue-statedir.e2e.test.ts
```
