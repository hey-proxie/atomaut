# HEY-618: check:changed plans in a small heap, and is booked what a whole check takes

The planner keeps no syntax node in its cached units, so it plans a change of about 80 files in a 1 GB heap. `budget run` books `check:changed` no less than 5 GiB.

Acceptance:

```bash
for f in src/packaging/check-changed/check-changed-declarations.test.ts src/ticket-mode/jobserver/suite-memory.test.ts src/ticket-mode/jobserver/budget-command-suite.test.ts src/ticket-mode/jobserver/budget-command-killed.test.ts src/ticket-mode/jobserver/socket.test.ts src/ticket-mode/jobserver/leased-command/yielding.test.ts; do
  node --import ./src/test-host/test-host-setup.ts --test "$f" || exit 1
done
env NODE_OPTIONS= node --max-old-space-size=1024 scripts/check-changed/selection-bench.ts --merges 1 --base ffb72351ff
```
