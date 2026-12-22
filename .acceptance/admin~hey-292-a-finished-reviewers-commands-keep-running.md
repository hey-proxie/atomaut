A finished reviewer's command outlived its pane and held the host's disk. The pass that ends left scopes (HEY-244) looked only at units with a ticket or batch run folder. It now covers reviewer, new-ticket, verifier and publish runs too: such a scope is stopped when two completed passes find it left, and it was seen in a pane or its processes name the board's herdr session. `reconcile` runs the pass once at start, and the reviewer's prompt carries a search rule (HEY-292).

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/run-scope/end-left-scopes.test.ts src/ticket-mode/run-scope/live.test.ts src/ticket-mode/pool-readopt.test.ts plugins/atomic-reviewer/search-rule.test.ts plugins/atomic-reviewer/prompt.test.ts plugins/atomic-reviewer/port.test.ts
```

Mutation: in `src/ticket-mode/run-scope/end-left-scopes.ts`'s `isBoards`, return false for a unit with no run folder, and "HEY-292: a finished reviewer's leftover command is stopped at the second pass that finds no pane for it, and the log names the scope and what it held, once" fails.

Consumer-declaration: none -- no host file key or contract changes.
