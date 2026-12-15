Step 1 of 2 of HEY-91. The tickets' reviewer gate (`loadReviewerGate` in `src/ticket-mode/reviewer-port.ts`) loads no row-mode module: what it takes moved, unchanged, from `src/wake/*` and `src/work-gate/*` into `src/ticket-mode/reviewer-gate/`, with the synchronous forms in `src/reviewer-gate-sync.ts`. The gate still refuses a project whose role briefs or roster it cannot read (`reviewer-gate/gate-declarations.ts`). `src/packaging/row-mode-cycle.test.ts` is now ADR 0019's closure guard: the cut seams reach no row-mode module at any depth, and every other seam is listed in `KNOWN_SEAMS`, which only shrinks.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/packaging/row-mode-cycle.test.ts src/lib/import-cycles.test.ts src/ticket-mode/reviewer-gate src/ticket-mode/serve-ticket-only-host.test.ts plugins/atomic-reviewer
```

Mutation: add `import "../../wake/seat-reset.ts";` to `src/ticket-mode/reviewer-gate/verdict-orders.ts`, and the closure and seam tests of `row-mode-cycle.test.ts` fail, naming the chain and the new seam (so does its cycle test).

Consumer-declaration: none -- no host file key or plugin contract changes; `ReviewerGate` in `src/plugins/manifest.ts` keeps every member.
