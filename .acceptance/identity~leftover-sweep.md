The sweep renames the last two test files that still carried the tool's old name -- `host-install-atomaut-launcher.test.ts` and `work-gate-trunk-red-atomaut.test.ts` -- and moves every reference with them: the history-ratchet entry in `work-gate.test.ts`, the two rows of `docs/project-tree-dependency.md`, and the two `eslint-suppressions.json` entries, re-keyed to the new paths with their counts unchanged. It updates the present-tense tool self-references in the living docs -- `AGENTS.md`, `SECURITY.md`, the development and ticket-mode guides, `run-eval.md`, `answering-a-run.md`, `messaging.md`, `plugins-versus-host-json-keys.md` and `installing-and-updating.md`, whose refusal example now matches what `command-guard.ts` prints (`atomaut <command>: refused:`). What stays is kept on purpose: historical citations and row refs, state paths (`~/.agent-org`, `~/.config/agent-org`, `~/.cache/a11ign`), host paths and unit names, the `agentOrg` contract field, the `agent-org/review` check context, and the fixture project names.

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/packaging/host-install-atomaut-launcher.test.ts src/work-gate-trunk-red-atomaut.test.ts src/packaging/work-gate.test.ts
npm run typecheck
npm run lint
```

Mutation: rename the two test files and revert `work-gate.test.ts`'s population entry to the old name and the history ratchet fails, the renamed launcher file joining the population undeclared; revert either suppressions re-key and lint reports the renamed file's recorded violations.

Consumer-declaration: none -- no host file key or contract changes.
