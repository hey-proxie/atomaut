/**
 * The named cases of the simulator (HEY-643), which its tests check and `merge-batch.ts simulate` prints. Every commit here is made up.
 */
import type { Cell, Scenario, ScenarioPull } from "./simulator.types.ts";

export const MATRIX: readonly Cell[] = [
  { check: "gate", platform: "ubuntu-latest", minutes: 10, command: "pnpm test" },
  { check: "gate", platform: "macos-latest", minutes: 12, command: "pnpm test" },
];

/** Pull request `number`, to `main`, with the head `h<number>` and one file of its own, `over` replacing any of that. */
export const change = (number: number, over: Partial<ScenarioPull> = {}): ScenarioPull =>
  ({ number, target: "main", head: `h${number}`, files: [`src/${number}.ts`], after: [], ...over });

/** Three changes to `main` against the matrix, `over` replacing any of that. */
const queue = (over: Partial<Scenario>): Scenario => ({ required: MATRIX, bases: { main: "m0" }, pulls: [change(1), change(2), change(3)], ...over });

export const SCENARIOS = {
  "bad-middle": queue({ failing: [{ commits: ["h2"], test: "two breaks the build" }] }),
  "interaction": queue({ failing: [{ commits: ["h1", "h2"], test: "one and two disagree" }] }),
  "base-update": queue({ happenings: [{ at: 5, kind: "base", target: "main", commit: "m1" }] }),
  "red-base": queue({ happenings: [{ at: 5, kind: "base", target: "main", commit: "m1" }], failing: [{ commits: ["m1"], test: "main is broken" }] }),
  "restart": queue({ happenings: [{ at: 5, kind: "restart" }] }),
  "flaky-runner": queue({ unstarted: [{ commits: ["h1"], times: 1, cause: "the runner was lost" }] }),
  "broken-runner": queue({ unstarted: [{ commits: ["h1"], times: 2, cause: "no runner took the job" }] }),
  "stale-approval": queue({ happenings: [{ at: 5, kind: "push", number: 2, head: "h2b" }] }),
  "stack": queue({ pulls: [change(1), change(2, { after: [1] }), change(3)], failing: [{ commits: ["h1"], test: "one breaks the build" }] }),
} as const satisfies Record<string, Scenario>;
