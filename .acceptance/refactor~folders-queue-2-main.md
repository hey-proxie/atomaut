Files of `src/ticket-mode/queue` move into folders named for what they do. Only paths change, and with them the order of import lines, which the linter sorts by path. No re-export is left at an old path. This is the second of two. `queue-entries-and-outcomes`, `queue-transitions` and `run-log` stay at the top: the rest of the code imports them most. No file that moves is started by path from outside the repository. No test is removed or renamed.

Acceptance:

```bash
set -euo pipefail
node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/queue/review/queue-rereview.test.ts src/ticket-mode/queue/review/queue-standoff.test.ts src/ticket-mode/queue/rounds/queue-cap-no-planner.test.ts src/ticket-mode/queue/rounds/queue-finding-rounds.test.ts src/ticket-mode/queue/rounds/queue-round-pulls.test.ts
```
