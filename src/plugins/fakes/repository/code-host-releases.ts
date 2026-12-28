/**
 * `readReleasesHolding` (contract 5.11) over what a test seeded in `state`, each read recorded in `calls` as `readReleasesHolding <repository> <commits>`. `holds` says whether the fake holds a repository it was seeded no releases for.
 */
import { present } from "../../../lib/present.ts";
import type { CodeHost } from "../../contracts/code-host.types.ts";
import type { RepositoryHold } from "../checks/code-host-ci.types.ts";
import type { FakeReleases } from "./code-host-releases.types.ts";

export function releasesOf(state: FakeReleases, holds: RepositoryHold, calls: string[]): Required<Pick<CodeHost, "readReleasesHolding">> {
  return {
    async readReleasesHolding(repository, commits) {
      calls.push(`readReleasesHolding ${repository} ${commits.join(" ")}`);
      const unseeded = holds(repository) ? { publishes: false, held: [] } : null;
      const seeded = state.releases.has(repository) ? present(state.releases.get(repository), "the releases seeded for the repository") : unseeded;
      return seeded === null ? null : { publishes: seeded.publishes, held: commits.filter((commit) => seeded.held.includes(commit)), unread: [] };
    },
  };
}
