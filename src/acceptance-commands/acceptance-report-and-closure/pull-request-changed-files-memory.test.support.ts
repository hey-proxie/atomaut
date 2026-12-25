/**
 * Test support: `PullRequestGit` answered from plain data, with no program started. `src/packaging/acceptance-commands/mutation-and-measured.e2e.test.ts` runs one list of cases against this and git.
 */
import type { PullRequestGit } from "./pull-request-changed-files.types.ts";

/** A checkout: the parents of `HEAD` it holds now and after a fetch (none when the fetch fails), and each path the merge changes with git's letter for how. */
export type MemoryCheckout = Readonly<{ parents: number; afterDeepen?: number; changes?: readonly (readonly [string, string])[] }>;

export function memoryPullRequestGit(checkout: MemoryCheckout): PullRequestGit {
  let parents = checkout.parents;
  return {
    parentCount: () => parents,
    deepen: () => {
      if (checkout.afterDeepen === undefined) throw new Error("fatal: 'origin' does not appear to be a git repository");
      parents = checkout.afterDeepen;
    },
    changed: (filter) => (checkout.changes ?? []).filter(([status]) => filter.includes(status)).map(([, path]) => path).sort(),
  };
}
