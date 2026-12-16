The board reads the host's pressure and serves a live budget (HEY-143, step 1 of 3). Every five seconds it reads PSI, memory, swap, load and each run scope's use, says whether the host is calm, busy or under pressure, learns peaks into `<stateDir>/resource-peaks.json`, and serves `budget`, `acquire`, `release` and `heartbeat` on `<stateDir>/jobserver.sock`. `agent-org budget`, the `budget` MCP tool and `GET /api/budget` read it. It changes nothing about what the board starts or how a run is capped.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/host-pressure src/ticket-mode/jobserver src/ticket-mode/budget-route.test.ts src/mcp/budget-tool.test.ts src/mcp/server.test.ts
```

The tests drive a made-up host and a real socket in a throwaway folder, so they say nothing about how a live host stalls under load.

Consumer-declaration: none -- no host file key or contract changes. An instance gains one socket and one file in its state directory, and a new command.
