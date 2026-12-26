/**
 * Test support: `CopyGit` answered from `MemoryRepository`s, with no program started. `tool-copy-git.e2e.test.ts` runs one list of cases against this and git.
 */
import type { MemoryRepository } from "../../lib/git/memory-repository.test.support.ts";
import { SHORT_SHA } from "./tool-copy-git.ts";
import type { Ancestry, AncestryPair, CopyGit, CopyRepositories } from "./index.types.ts";
import type { MemoryLookup } from "./tool-copy-git-memory.test.support.types.ts";

/** The stand-in over the repositories `at` their folders, with these `tags`; a test may go on adding to both. */
export function memoryCopyGit({ at, tags }: CopyRepositories): CopyGit {
  const commitOf = (repository: string, revision: string): string | null => answered(() => at.get(repository)?.resolve(revision.replace("^{commit}", "")));
  return {
    exactTag: (root) => [...tags].find((tag) => commitOf(root, tag) !== null && commitOf(root, tag) === commitOf(root, "HEAD")) ?? null,
    shortHead: (root) => commitOf(root, "HEAD")?.slice(0, SHORT_SHA) ?? null,
    commitOf,
    ancestry: (repository, pair) => ancestry(at.get(repository), pair),
  };
}

function answered(ask: MemoryLookup): string | null {
  try {
    return ask() ?? null;
  } catch {
    return null;
  }
}

/** Whether `ancestor` comes before `commit` in `repository`. Either sha may be given by its first digits, as a `main-<sha>` folder names it. */
function ancestry(repository: MemoryRepository | undefined, { ancestor, commit }: AncestryPair): Ancestry {
  const full = (given: string): string | undefined => [...(repository?.commits.keys() ?? [])].find((sha) => sha.startsWith(given));
  const [before, after] = [full(ancestor), full(commit)];
  if (repository === undefined || before === undefined || after === undefined) return "unknown";
  return repository.ancestors(after).has(before) ? "ancestor" : "not-ancestor";
}
