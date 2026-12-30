A module of the board that is split keeps the synchronous calls it had, and no split adds one.

- Calls may move between `x.ts`, which the base counted, and the modules of its own folder `x/`, at any depth, while they make no more calls together than on the base.
- One call more is refused, as is a call that moves to a module beside it, or into the folder of a module that the base did not count.
- A call does not leave the count by moving to a part that is handed the function under its other name: the parts of a split module share those names, as they did when they were one file. The same name in another module, or in a part that declares or imports its own, is no call.
- A variable that holds a synchronous function is another name for it, and each use of it counts.
- No recorded count changes.

What it does not hold: within one split module a call may be taken out and another put in, since only their total is held. That was so within one file before. A function handed to a module outside the split under another name is counted where it is handed on, and not where it is used, as before.

Acceptance:

```bash
set -euo pipefail
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/packaging/blocking-calls/blocking-calls-ratchet.test.ts src/packaging/blocking-calls/blocking-calls-ratchet.e2e.test.ts src/ticket-mode/request-threads/board-thread-sync-guard.test.ts src/ticket-mode/request-threads/synchronous-calls.test.ts src/ticket-mode/request-threads/base-counts.test.ts
```
