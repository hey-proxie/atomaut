// @ts-check
import type { CodeHost } from "../../contracts/code-host.ts";
import type { FakeMergedPulls, FakeMergedPullsWorld } from "./code-host-merged-pulls.types.ts";

/**
 * `readMergedPulls` (contract 5.9) over what a test seeds, recorded in the world's calls. A repository the fake holds nothing of is unread, as a host answers one it cannot resolve.
 * @param seeded the merged pull requests a test seeds, by repository
 * @param world the pull requests and repositories the fake holds, and where the call is recorded
 */
export function mergedPullsOf(seeded: FakeMergedPulls, world: FakeMergedPullsWorld): Required<Pick<CodeHost, "readMergedPulls">> {
  const isKnown = (repository: string): boolean => seeded.has(repository) || world.repositories.has(repository) || world.pulls.values().some((pull) => pull.repository === repository);
  return {
    async readMergedPulls(repositories, { since, until }) {
      world.calls.push(`readMergedPulls ${repositories.join(" ")} ${since} ${until}`);
      const isWithin = (at: string): boolean => Date.parse(at) >= Date.parse(since) && Date.parse(at) < Date.parse(until);
      return repositories.map((repository) => ({ repository, pulls: isKnown(repository) ? (seeded.get(repository) ?? []).filter(({ mergedAt }) => isWithin(mergedAt)) : null }));
    },
  };
}
