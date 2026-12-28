// @ts-check
import type { CodeHost } from "../../contracts/code-host.ts";
import type { FakeQueuedHeads, FakeUnqueued, FakeUnqueuedWorld } from "./code-host-unqueued.types.ts";

export function queuedHeadsOf(heads: FakeQueuedHeads, calls: string[]): Required<Pick<CodeHost, "readQueuedHead">> {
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
export function unqueuedOf(seeded: FakeUnqueued, world: FakeUnqueuedWorld): Required<Pick<CodeHost, "readApprovedUnqueued">> {
  const isKnown = (repository: string): boolean => seeded.has(repository) || world.repositories.has(repository) || world.pulls.values().some((pull) => pull.repository === repository);
  return {
    async readApprovedUnqueued(repositories) {
      world.calls.push(`readApprovedUnqueued ${repositories.join(" ")}`);
      return repositories.map((repository) => (isKnown(repository) ? { repository, pulls: seeded.get(repository) ?? [], complete: true } : { repository, pulls: null, complete: false }));
    },
  };
}
