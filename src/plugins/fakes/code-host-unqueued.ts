// @ts-check
import type { CodeHost } from "../contracts/code-host.ts";
import type { UnqueuedPull } from "../contracts/code-host-unqueued.types.ts";

/** What the fake needs of a pull request it holds: its repository. */
type HeldPull = Readonly<{ repository: string }>;

/** What the fake holds of the approved pull requests that are neither armed nor queued, by repository, and what a test sets. */
export type FakeUnqueued = Map<string, readonly UnqueuedPull[]>;

/** The head each merge group was built from, by `url groupCommit` (contract 5.6): a group a test seeds none for is one the host cannot say. */
export type FakeQueuedHeads = Map<string, string>;

export function queuedHeadsOf(heads: FakeQueuedHeads, calls: string[]): Pick<CodeHost, "readQueuedHead"> {
  return {
    async readQueuedHead(url, groupCommit) {
      calls.push(`readQueuedHead ${url} ${groupCommit}`);
      return heads.get(`${url} ${groupCommit}`) ?? null;
    },
  };
}

/**
 * `readApprovedUnqueued` (contract 5.6) over what a test seeds, recorded in `calls`. A repository the fake holds nothing of (no seed, no pull request, not one of its repositories) is unread, as a host answers one it cannot resolve.
 * @param seeded the pull requests a test seeds, by repository
 * @param world the pull requests and repositories the fake holds, and where the call is recorded
 */
export function unqueuedOf(seeded: FakeUnqueued, world: Readonly<{ pulls: ReadonlyMap<string, HeldPull>; repositories: ReadonlySet<string>; calls: string[] }>): Pick<CodeHost, "readApprovedUnqueued"> {
  const knows = (repository: string): boolean => seeded.has(repository) || world.repositories.has(repository) || [...world.pulls.values()].some((pull) => pull.repository === repository);
  return {
    async readApprovedUnqueued(repositories) {
      world.calls.push(`readApprovedUnqueued ${repositories.join(" ")}`);
      return repositories.map((repository) => (knows(repository) ? { repository, pulls: seeded.get(repository) ?? [], complete: true } : { repository, pulls: null, complete: false }));
    },
  };
}
