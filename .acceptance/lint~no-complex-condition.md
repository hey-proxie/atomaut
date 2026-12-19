Every `clean-code-book/no-complex-condition` report in the tree is fixed -- 143 across 115 files -- by naming the compound test instead of writing it inline. A plain `if` at a function body's level hoists a descriptive `const` above it (the rule checks condition positions only); a condition embedded in an expression, sitting at an `else if`, or in a function already at the twelve-line cap becomes a named predicate placed below its caller, with full jsdoc. Two conditions that narrowed through the test itself became type guards -- `isGhName` in `src/ticket-port/ticket-port.test.ts` and `isFileUrl` in `src/lib/walk-scope.ts` -- and two rely on TypeScript 4.4 aliased-condition narrowing: `noKinds` in `src/work-gate/org-health.ts` and `knownVerdict` in `src/work-gate/tick/tick-decisions-and-flags.ts`. No behavior changes: every rewritten condition is the same test under a name. `eslint-suppressions.json` drops the rule's 143 entries and nothing else.

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/trace/swimlane.test.ts src/trace/waterfall.test.ts src/trace/trace.test.ts src/trace/freshness.test.ts src/trace/growth.test.ts src/trace/aggregate.test.ts src/trunk-red.test.ts src/triage-provider.test.ts src/work-gate/org-health.test.ts src/ticket-port/ticket-port.test.ts
npm run typecheck
npm run lint
```

Mutation: make `settlesPull` in `src/trace/trace.ts` match only `merged` and `trace.test.ts`'s SETTLED case fails -- atomaut pull request 6 (closed) is no longer settled, so it is read again and the call count goes from 2 to 4; make `newerThan` in `src/trace/freshness.ts` return false always and `freshness.test.ts`'s newest-turn reads fail (the store's newest turn is never seen); make `replacesSeen` in `src/trace/waterfall.ts` return `held !== undefined` and `waterfall.test.ts`'s CI cases fail (no run is kept for its key).

Consumer-declaration: none -- no host file key or contract changes; the tool's behaviour is unchanged, only the shape of its conditions.