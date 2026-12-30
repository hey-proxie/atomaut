/**
 * Test support: `TagGit` answered from a `MemoryRepository`, with no program started. `ui-asset-git.e2e.test.ts` runs one list of cases against this and git.
 */
import type { TaggedCommit } from "../../../scripts/ui-asset.types.ts";
import type { TagGit } from "../../../scripts/ui-asset/ui-asset-program.ts";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import type { MemoryRepository } from "../../lib/git/memory-repository.test.support.ts";
import { present } from "../../lib/present.ts";

/**
 * The stand-in over `repository`, whose refs named in `tags` are its tags.
 * @param repository the commits and refs
 * @param tags the names of the refs that are tags, which a test may go on adding to
 */
export function memoryTagGit(repository: MemoryRepository, tags: ReadonlySet<string>): TagGit {
  const named = (commit: string): string[] => [...tags].filter((tag) => repository.resolve(tag) === commit).toSorted(compareCodeUnits);
  return {
    commitOf: (sha) => repository.resolve(sha),
    taggedCommits: () => taggedCommits(repository, tags),
    tagsAt: named,
  };
}

function taggedCommits(repository: MemoryRepository, tags: ReadonlySet<string>): TaggedCommit[] {
  const commits = new Set([...tags].filter((tag) => tag.startsWith("v")).map((tag) => repository.resolve(tag)));
  return [...commits].map((commit) => ({ commit, firstParent: present(repository.commits.get(commit), "the commit record of the tagged commit").parents[0] ?? "" }));
}
