`AGENTS.md` now says how to write an `rm` target built from a variable, so a session that did not come from the board sees the rule the worker brief already carries.

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/packaging/agents-md-rm-guard.test.ts src/ticket-mode/worker-files.test.ts
```

Mutation: drop the "Shell deletes" bullet from `AGENTS.md` and the first test of `agents-md-rm-guard.test.ts` fails; take the guard sentence out of `STALLING_COMMANDS` and its second test fails.

Consumer-declaration: none -- guidance and a test only; no host-file key, command or contract changes.
