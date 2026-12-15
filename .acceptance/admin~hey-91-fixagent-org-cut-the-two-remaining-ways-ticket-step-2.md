Step 2 of 2 of HEY-91 (step 1, the reviewer gate, merged as #2292). `src/prompt-session.ts` reaches no row-mode module, and is out of every import cycle with row mode: what it took from `src/wake/*`, `src/work-gate/*`, `src/org-health/*` and `src/account-limit.ts` (the handoff queue, the order clock, the context reset and the text an order is delivered as, the seat's allowance, and the canary flag it reads) moved, unchanged, into `src/ticket-mode/seat-prompt/`, and the synchronous re-point of a reviewer's checkout moved into `src/reviewer-gate-sync.ts`. The row-mode files import it back and re-export what their own importers still name. `src/packaging/row-mode-cycle.test.ts` now holds `src/prompt-session.ts` on the ticket side, and holds it and `src/ticket-mode/seat-prompt/` to reaching no row-mode module at any depth; the "HEY-91 step 2" lines left `KNOWN_SEAMS`, which only shrinks.

Acceptance:
```bash
npx rstest run --config scripts/rstest/rstest.config.ts src/packaging/row-mode-cycle.test.ts src/lib/import-cycles.test.ts src/packaging/prompt-session.test.ts src/packaging/prompt-session-direct-record.test.ts src/prompt-session-allowance.test.ts src/prompt-session-live.test.ts src/wake/allowance-refusal.test.ts src/messaging/converse.test.ts src/ticket-mode/pr-open-ticket-only-host.test.ts src/packaging/project-vocabulary.test.ts
```

Mutation: add `import "../../wake/seat-reset.ts";` to `src/ticket-mode/seat-prompt/order-clock.ts`, or `import "./wake/fyi-queue.ts";` to `src/prompt-session.ts`, and the closure and seam tests of `row-mode-cycle.test.ts` fail, naming the chain.

Consumer-declaration: none -- no host file key, plugin contract or file format changes. The handoff queue file, `prompt:session`'s exit codes and the refusal texts are the ones they were.
