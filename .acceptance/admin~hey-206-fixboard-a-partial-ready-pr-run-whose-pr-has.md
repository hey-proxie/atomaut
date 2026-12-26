Respond to review answers a partial run whose pull request is open although its ticket reads Completed, the round survives its start while the pull request is open, and a state set with `set_state` is read again.

Acceptance:
```bash
set -euo pipefail
cd src/ticket-mode
for test in partial-pulls/respond-on-open-partial board-view/run-statuses-and-offers queue/queue-review-rounds pool-settle/pool-settled-drop board-routes/tracker-write-moved; do
  node --import ../test-host/test-host-setup.ts --test "$test.test.ts"
done
```
