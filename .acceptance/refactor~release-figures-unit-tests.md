The five heaviest test files of the release figures and of the sweep, eval and outcome-clock readings start no program, except that `src/packaging/outcome-clock-feed.test.ts` still runs the gate once as a process (108 programs, 467 before). The figures are computed as before.

- The other four are `src/readings/dora-ancestry-from-the-clone.test.ts`, `src/readings/dora-budget-spent-is-not-a-timeout.test.ts`, `src/readings/run-eval.test.ts` and `src/readings/sweep-window.test.ts`. `src/packaging/outcome-clock.test.ts` is not changed and still starts about 83; other files of the area that start a few are listed in `spawn-limits.baseline.json`.
- What the readings ask of a clone goes through `src/dora/clone-git.ts`. One list of cases holds real git and the in-memory stand-in to the same answers.
- What a real program has to show is in `*.e2e.test.ts`.

Acceptance:
```bash
set -euo pipefail
npx eslint src/dora src/readings src/run-eval src/region-paths src/specs/region-paths.ts src/packaging/outcome-clock-feed.test.ts
A11Y_RSTEST_FULL_REPORT=1 npx rstest run --config scripts/rstest/rstest.config.ts src/dora src/readings src/run-eval src/region-paths src/specs src/packaging/outcome-clock-feed.test.ts src/packaging/outcome-clock.test.ts src/packaging/spawn-limits-ratchet.test.ts src/packaging/test-spawns-ratchet.test.ts
```
