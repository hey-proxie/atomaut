The board reads the host's memory (HEY-141, step 3 of 3). At 85% used it starts no new run until less than 80% is used, writes one `host-memory` board signal naming the largest run and types one line into that run's pane. `board_status` has a `Memory:` line, read through `GET /api/host`, and the watchdog logs memory at or past 85%.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/host-memory src/ticket-mode/host-route.test.ts src/ticket-mode/watchdog.test.ts src/mcp/host-lines.test.ts
```

The tests give the pool, the route and the watchdog their readings, and read `meminfo` and a slice directory from fixture files, so the block says nothing about a live host.

Consumer-declaration: none -- no host file key or contract changes. `GET /api/host` gains `memory` and `runs`.
