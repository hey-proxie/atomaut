The board admits by fit and freezes instead of holding at a fixed percentage (HEY-143, step 2 of 3). A run, a reviewer, the publish run and a new-ticket run start when the peak learnt for their kind fits what is free, and wait with a reason otherwise. Under memory pressure the largest run that is not the board's own is frozen and later thawed. Services outside the runs are counted. `board_status` shows the pressure, what waits and what is frozen.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/host-pressure src/ticket-mode/jobserver src/ticket-mode/host-route.test.ts src/mcp/host-lines.test.ts src/mcp/read-tools.test.ts src/ticket-mode/watchdog.test.ts src/ticket-mode/board-signals src/ticket-mode/stalls src/ticket-mode/run-scope/cap-pane.test.ts src/ticket-mode/pool-resume.test.ts
```

The tests drive a made-up host, fake herdr and fake cgroup writes, so they say nothing about how a live host stalls under load or whether the kernel freezes a real scope.

Consumer-declaration: none -- no host file key or contract changes. An instance gains one file in its state directory (`frozen-runs.json`), and `GET /api/host` gives `pressure` in place of `memory` and `runs`.
