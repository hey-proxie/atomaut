HEY-539: no test here passes or fails by the machine's speed. The stall test counts reads and thread CPU time, the load test's boards pass only when asked and are stopped once their programs ended, a settings read in `loop-minutes.test.ts` asks no tracker, and the suite's offline guard covers `node:http` and `node:https`. The hook reads a command's option runners in one pass.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/shell-reading/shell-handoffs.test.ts src/ticket-mode/board-route-hooks/hook-mcp.test.ts src/ticket-mode/request-threads/request-thread-load.test.ts src/ticket-mode/instance-health/loop-minutes.test.ts src/ticket-mode/loop-load/loop-load-stand-ins.test.ts src/test-host/offline-request.test.ts src/test-host/offline-fetch.e2e.test.ts
```

Mutation: put `runPositions(words).flatMap((at) => runnerScripts(words.slice(at)))` back in `handedScripts`, and the read-count test fails for all five shapes.

Consumer-declaration: none -- no host file key or contract changes.
