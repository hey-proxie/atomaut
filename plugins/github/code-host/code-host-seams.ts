import type { PluginDeps } from "../../../src/plugins/manifest.ts";
import { createCallCounter, countingDependencies } from "../calls/call-counter.ts";
import { conditionalReads } from "../calls/conditional-reads.ts";
import { createPullSnapshots } from "../pulls/pull-snapshot.ts";
import { asyncGhRunner } from "../gh.ts";
import { createReviewReads } from "../reviews/reviews.ts";

/** What the operations of the GitHub code host share. The synchronous runner is not among them: `armMerge` alone makes one of its own, and `sync-gh-guard.test.ts` holds every other operation to that. */
export type HostSeams = ReturnType<typeof hostSeamsOf>;

/**
 * The runners, the snapshots and the readers one code host's operations are made over.
 * @param rawDeps the plugin's dependencies
 * @param now the clock the shared answers are kept by
 */
export function hostSeamsOf(rawDeps: PluginDeps, now: () => number) {
  const counter = createCallCounter({ now, log: rawDeps.log });
  const deps = countingDependencies(rawDeps, counter);
  const ghAsync = asyncGhRunner(deps);
  const snapshots = createPullSnapshots({ gh: ghAsync, now });
  const reviews = createReviewReads({ snapshots, now });
  return { counter, deps, ghAsync, restAsync: conditionalReads(ghAsync, counter), snapshots, reviews, ...invalidatingWrites(snapshots) };
}

/**
 * The two ways a write is run: it drops what was read of the `repositories` it touched, however it ended, so the next read of them is a fresh one. `writingAsync` is for a write that answers a promise.
 * @param snapshots the snapshots whose reads a write drops
 */
function invalidatingWrites(snapshots: Pick<ReturnType<typeof createPullSnapshots>, "invalidate">) {
  const drop = (repositories: readonly string[]): void => { for (const repository of repositories) snapshots.invalidate(repository); };
  return {
    writing: <T>(repositories: readonly string[], write: () => T): T => writeThenDrop(drop, repositories, write),
    writingAsync: async <T>(repositories: readonly string[], write: () => Promise<T>): Promise<T> => writeThenDropAsync(drop, repositories, write),
  };
}

function writeThenDrop<T>(drop: (repositories: readonly string[]) => void, repositories: readonly string[], write: () => T): T {
  try {
    return write();
  } finally {
    drop(repositories);
  }
}

async function writeThenDropAsync<T>(drop: (repositories: readonly string[]) => void, repositories: readonly string[], write: () => Promise<T>): Promise<T> {
  try {
    return await write();
  } finally {
    drop(repositories);
  }
}
