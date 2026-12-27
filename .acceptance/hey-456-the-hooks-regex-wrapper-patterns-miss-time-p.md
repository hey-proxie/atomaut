The ticket hook's three wrapper-based refusals (the board's MCP server, `ticket:pair`, the host's services) now read a listed wrapper's options, the value each option takes, and a wrapper named by its path (`sudo`, `setsid` and `ssh` included). A long chain of wrappers no longer stalls the hook, in that pattern or in the shell reader.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/board-route-hooks/hook-mcp.test.ts src/ticket-mode/command-hooks/hook-pair-command.test.ts src/ticket-mode/command-hooks/hook-host-services.test.ts src/ticket-mode/shell-reading/shell-handoffs.test.ts
```

Mutation: drop the letter `a` from `env`'s options in `src/ticket-mode/hook.ts`, and the "behind env -a" rows fail.
