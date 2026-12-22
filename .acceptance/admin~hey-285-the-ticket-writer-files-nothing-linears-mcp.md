Linear's MCP server renamed its tools, and the board granted them by their old names, so every new-ticket run failed. The hook now judges each new name in the Linear manifest's `renamedTools` table as the old name it stands for: the old connector patterns, the read-only rule, the filing refusal, the writer's grant and the ticket cap apply unchanged, and a name the table does not list stays refused. A creation is recorded with its UUID, which the new attach tools name a ticket by, and a creation whose key cannot be read stops further creations (HEY-285, step 1 of 3).

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts plugins/linear/hook.test.ts plugins/linear/writing.test.ts src/plugins/renamed-tools.test.ts src/plugins/registry.test.ts src/ticket-mode/writer.test.ts src/ticket-mode/worker-files.test.ts src/ticket-mode/hook.test.ts
```

Mutation: in `src/ticket-mode/hook.ts`'s `mcpToolVerdict`, test the connector patterns against `toolName` rather than `name`, and "HEY-285: the renamed reads are allowed by the host's old patterns, to a build worker and to a verifier run, which has no filing tool" fails.
