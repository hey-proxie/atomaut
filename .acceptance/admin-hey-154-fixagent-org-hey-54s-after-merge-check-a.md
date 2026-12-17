Step 1 of 2 of HEY-154: a way to read the median HEY-54's After-merge check asks for, and four funnel cuts that take the plugins' tests and the reviewer gate out of row mode's and the gate's closure. `node scripts/selection-bench.ts --merges <n>` replays the last `n` first-parent merges of `origin/main` (or `--base <ref>`) through `check:changed`'s own selection over the checkout's tree and prints a line per merge, the median share of the suite over all `n` (a fallback counts as the whole suite) and the median over those that did not fall back. `realPluginDeps` takes `reviewing` as a required field, so `src/plugins/active.ts` imports no reviewer gate and every caller hands its own; `fakePluginDeps` hands a `reviewing` that refuses by name. `cloneOfKey` moves to `src/clone-of-key.ts` and the removal log to `src/worktree-removal-log.ts` (both re-exported from where they were), so nothing under `src/ticket-mode/reviewer-gate/` reaches `src/claim-stall/` or `src/plugins/rows.ts`. HEY-54's line is not restated.

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/packaging/selection-bench.test.ts src/packaging/selection-funnels.test.ts src/ticket-mode/request-thread-guard.test.ts src/plugins plugins/atomic-reviewer
npm run typecheck
node scripts/selection-bench.ts --merges 40
```

Mutation: put `import { gateHelpers } from "./reviewing-gate.ts"` back in `src/plugins/active.ts`, or import `cloneOfKey` in `review-checkout.ts` from `claim-stall/stall-causes-and-claim-readings.ts`, and `selection-funnels.test.ts` fails naming the chain of imports.

Consumer-declaration: none -- no host file key, command or published surface changes.
