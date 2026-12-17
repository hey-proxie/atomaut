`agent-org mcp` has a `write_tickets` tool (`src/mcp/writer-tool.ts`) that posts a quick, auto placed request to `/api/writer` marked as an agent's and answers the id of the request that call made. The route (`agentWriterRequest` in `src/ticket-mode/server.ts`, through `queueAgentWriterRequest` in `src/ticket-mode/board-filing/writer-requests.ts`) holds an agent's request by the daily cap and a full tracker (`agent-hold.ts`, the same hold the board's own filing uses). A run, which never reaches the tool, writes `writer-request.json` in its ticket's folder and the filing pass queues each entry once; ticket mode's run instructions say so (`SESSION_WAIT_SENTENCE`).

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/mcp/writer-tool.test.ts src/mcp/server.test.ts src/ticket-mode/writer-agent-route.test.ts src/ticket-mode/board-filing src/ticket-mode/hook-mcp.test.ts src/ticket-mode/escalation.test.ts
```
