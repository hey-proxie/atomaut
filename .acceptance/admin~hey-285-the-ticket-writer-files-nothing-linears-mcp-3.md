The board files the tickets a new-ticket run writes (HEY-285, step 3): with a tracker that has `runFiling` the run is granted no filing tool and ends on its tickets, an ungranted or unknown filing tool stays refused, requests that failed with one cause are one `request-failed` item, and a failed request can be read whole, asked again outside the daily cap and dismissed by id.

Acceptance:

```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/run-filing/file.test.ts plugins/linear/run-filing.test.ts plugins/linear/hook.test.ts src/ticket-mode/hook-writer-stop.test.ts src/mcp/writer-tool.test.ts src/mcp/action-tools.test.ts src/mcp/attention/failed-requests.test.ts src/ticket-mode/writer-agent-route.test.ts src/ticket-mode/pool.test.ts
```

Mutation: the `HEY-285` tests in these files, run against `origin/main`'s sources, fail there, except those that assert a kept refusal.
