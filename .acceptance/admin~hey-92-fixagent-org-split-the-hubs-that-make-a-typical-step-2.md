Step 2 of 2 of HEY-92 (ADR 0019 step 3). Cost tracing, `prices.ts`, `tokens.ts` and `codex-turns.ts`, moves unchanged from `src/trace/` into `src/ticket-mode/outcomes/`, with `costOf`, `readRecords` (and `takeLine`, `Rec`) and `subjectOfSession` (with `reviewerTarget`) in ticket-side leaves that `store.ts` and `wakes-per-row.ts` re-export. `src/ticket-mode/outcomes/` is in the closure guard's `CLOSED`, and the four step-3 seams left `KNOWN_SEAMS`. A change to `src/trace/store.ts` or `src/work-gate.ts` selects about 40% of the suite, from 54%. Modules selecting over half the suite: 454 on `origin/main`, 169 here. `src/ticket-mode/outcomes/cost-tracing-host-file.test.ts` runs each ticket-side entry point that loads cost tracing in a child process: it loads no `plugins/row-mode.ts`, reads the host file `$AGENT_ORG_HOST` names, and defaults with none.

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/packaging/row-mode-cycle.test.ts src/ticket-mode/outcomes src/wakes-per-row.test.ts src/trace
```

Mutation: copy `git show origin/main:src/trace/codex-turns.ts` to `src/ticket-mode/outcomes/codex-turns.ts` with its `./store.ts` imports pointed at `../../trace/store.ts`, and "the reviewer gate and its port reach no row-mode module at any depth" fails, naming the chain through `src/trace/store.ts`. Add `import "../../plugins/row-mode.ts";` to `src/ticket-mode/outcomes/reviewer-tokens.ts`, and four cases of `cost-tracing-host-file.test.ts` fail, naming the entry point that loaded it.

Consumer-declaration: none -- no host file key or plugin contract changes; every old import path re-exports.
