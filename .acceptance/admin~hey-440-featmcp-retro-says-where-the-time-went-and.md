The `retro` MCP tool and `atomaut retro` say where the time went (queued, planning, building, waiting, opened to first review, last approval to merged, opened to merged, per repository), what sent work back, what left the merge queue, what the board warned of and which files made runs wait, each beside the period before and with the runs behind it. `check_in` says in one line what is new or has doubled. Nothing is filed.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/retro-figures/ plugins/github/pulls/merged-pulls/merged-pulls.test.ts src/mcp/retro/retro-tool.test.ts src/ticket-mode/paperwork/gate.test.ts src/mcp/check-in/check-in-tool.test.ts src/ticket-mode/board-route-hooks/hook-board-log-routes.test.ts src/mcp/server.test.ts src/ticket-mode/host-pressure/read-notice.test.ts plugins/atomic-reviewer/prompt.test.ts
```

Consumer-declaration: none -- no existing host file changes meaning. `retro` needs no setting.
