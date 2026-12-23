On a board with no `tickets.monitoring.logs`, `atomaut errors` and the MCP's `errors` answer from that host's own systemd journal (`src/monitoring/own-journal/`), by the rules the store's lines are made with, at most 24 hours back. The first line names the host. Another host, a longer window, a host with no journal and a failed read are each refused in a line. With a store, the answer is as before.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/mcp/errors.test.ts src/monitoring/own-journal/own-journal.test.ts
```

Mutation: change one expression of the `shape` transform in `host/monitoring/vector/vector.yaml.in` alone and the comparison in `own-journal.test.ts` fails.

Consumer-declaration: none -- no host file key is added or changes what a value means; an absent `tickets.monitoring.logs` now answers from the host's journal instead of a 404.
