// @ts-check
/**
 * The fake's reads of a repository itself: whether it has a merge flow, and what it is called now.
 */

import type { CodeHost } from "../../contracts/code-host.types.ts";
import type { MergeFlow } from "../../contracts/code-host/merge-queue.types.ts";
import type { ArchiveState } from "../../contracts/code-host/repository-access.types.ts";

/**
 * The read of whether a repository has a merge flow (contract 1.25) over what a test seeded: null for a repository it was never given, as a host answers one it cannot read.
 * @param flows the merge flow of each repository a test seeded
 * @param calls where each read is recorded
 */
export function mergeFlowsOf(flows: Map<string, MergeFlow>, calls: string[]): Required<Pick<CodeHost, "readMergeFlow">> {
  return {
    async readMergeFlow(repository) {
      calls.push(`readMergeFlow ${repository}`);
      return flows.get(repository) ?? null;
    },
  };
}

/**
 * Whether the fake says a repository is archived (contract 5.23): what a test seeded, and null, "could not ask", for a repository it was told nothing of.
 *
 * @param states the state of each repository a test seeded
 * @param calls the calls the fake records
 */
export function archiveStatesOf(states: ReadonlyMap<string, ArchiveState | null>, calls: string[]): Required<Pick<CodeHost, "readArchiveState">> {
  return {
    async readArchiveState(repository) {
      calls.push(`readArchiveState ${repository}`);
      return states.get(repository) ?? null;
    },
  };
}

/**
 * What the fake says a repository is called now (contract 4.10): the name a test seeded, and null, "could not ask", for a repository it was told no name for.
 *
 * @param names the names the test seeded, by the name asked about
 * @param calls the calls the fake records
 */
export function repositoryNamesOf(names: ReadonlyMap<string, string | null>, calls: string[]): Required<Pick<CodeHost, "currentRepositoryName" | "readRepositoryName">> {
  const named = (call: string, repository: string): string | null => {
    calls.push(`${call} ${repository}`);
    return names.get(repository) ?? null;
  };
  return {
    currentRepositoryName: async (repository) => named("currentRepositoryName", repository),
    readRepositoryName: async (repository) => named("readRepositoryName", repository),
  };
}
