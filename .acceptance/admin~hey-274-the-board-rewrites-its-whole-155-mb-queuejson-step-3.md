The board shows its own load, and holds no work for pressure it causes itself (HEY-274, step 3 of 3). `GET /api/health` serves `load`: the bytes the board's threads wrote and the longest its loop was held in each of the last five minutes, and its share of the host's disk writes and CPU. The sidebar and `board_status` show the last minute, and `board_status` shows the share beside the pressure figure. A disk or CPU stall whose main cause is the board is set aside when the host is judged. `needs_attention` lists `board-load` past 60 MB a minute, past two blocks of 2 s in five minutes, or when the board is the main cause of a stall.

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/board-load src/ticket-mode/host-pressure/state.test.ts src/ticket-mode/host-pressure/watch.test.ts src/ticket-mode/jobserver/service.test.ts src/ticket-mode/health-route.test.ts src/mcp/host-lines.test.ts src/mcp/read-tools.test.ts src/mcp/attention/lanes.test.ts
```

Mutation: make `setAsideOf` in `src/ticket-mode/host-pressure/state.ts` answer `[]`, and `state.test.ts` and `service.test.ts` fail: the start waits with "host under pressure". Make `causedBy` in `src/ticket-mode/board-load/share.ts` leave out the 1 MB/s or the share of all bytes, and `share.test.ts` fails.

Consumer-declaration: none -- `/api/health` and `/api/host` gain fields, and no field, command or setting changes.
