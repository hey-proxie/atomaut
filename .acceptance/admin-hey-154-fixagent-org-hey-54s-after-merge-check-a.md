Step 2 of 2 of HEY-154: the outcome file and ticket references stop loading the queue. `declaredRemains`, the four-line rule that reads a worker's `partial` declaration, moves from `src/ticket-mode/queue/queue-entries-and-outcomes.ts` to `src/ticket-mode/declared-remains.ts`, a leaf that imports nothing; the queue's entry module re-exports it, so its importers are unchanged. `src/ticket-mode/outcome.ts` and `src/ticket-mode/ticket-references.ts` import it from there, and `outcome.ts` keeps only `import type` from the queue's entry module. `src/packaging/selection-funnels.test.ts` adds a guard: neither file reaches `queue-entries-and-outcomes.ts` or `queue/run-log.ts`. HEY-54's line is not restated.

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/packaging/selection-funnels.test.ts src/ticket-mode/outcome.test.ts src/ticket-mode/ticket-references.test.ts
npm run typecheck
node scripts/selection-bench.ts --merges 40
```

Mutation: put `import { declaredRemains } from "./queue/queue-entries-and-outcomes.ts"` back in `src/ticket-mode/outcome.ts` or `src/ticket-mode/ticket-references.ts`, and `selection-funnels.test.ts` fails naming the chain of imports.

Consumer-declaration: none -- no host file key, command or published surface changes.
