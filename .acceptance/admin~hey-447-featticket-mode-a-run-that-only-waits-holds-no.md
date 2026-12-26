A run that only waits holds no slot: a `working` run with a `waitingOn` whose agent has been idle for more than 10 minutes does not count to the maximum, and goes on at once when its wait ends, also over the maximum. A `set_max` tool sets the maximum through the Settings page's route, `board_status` says where the number comes from, and `check_in` names a run that has held a slot for over 2 hours doing nothing while another waits.

Acceptance:
```bash
node --import ./src/test-host/test-host-setup.ts --test src/ticket-mode/pool/waits/pool-wait-no-slot.test.ts src/ticket-mode/queue/slot-free-wait.test.ts src/mcp/host-tools/max-tool.test.ts
npx rstest run --config scripts/rstest/rstest.config.ts src/mcp/read-tools.test.ts src/mcp/read-tools/status-text.test.ts src/mcp/check-in/check-in-tool.test.ts src/mcp/server.test.ts src/ticket-mode/stalls/detect.test.ts src/ticket-mode/server/queue-run-actions.test.ts
```

Mutation: make `slotsHeld` count marked runs again, and the first three tests of `pool-wait-no-slot.test.ts` fail.

Consumer-declaration: none -- no host file key or contract changes.
