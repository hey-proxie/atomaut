/**
 * Test support: `CopyGit` answered from `MemoryRepository`s, with no program started. `tool-copy-git.e2e.test.ts` runs one list of cases against this and git.
 */
import type { MemoryRepository } from "../../lib/memory-repository.test.support.ts";
import { SHORT_SHA, type Ancestry, type CopyGit } from "./tool-copy-git.ts";

/** The repository each folder is, and the names of the tags among its refs. A folder that is not among them is no checkout. */
export type CopyRepositories = Readonly<{ at: Map<string, MemoryRepository>; tags: Set<string> }>;

/** The stand-in over the repositories `at` their folders, with these `tags`; a test may go on adding to both. */
export function memoryCopyGit({ at, tags }: CopyRepositories): CopyGit {
  const commitOf = (repo: string, revision: string): string | null => answered(() => at.get(repo)?.resolve(revision.replace("^{commit}", "")));
  return {
    exactTag: (root) => [...tags].find((tag) => commitOf(root, tag) !== null && commitOf(root, tag) === commitOf(root, "HEAD")) ?? null,
    shortHead: (root) => commitOf(root, "HEAD")?.slice(0, SHORT_SHA) ?? null,
    commitOf,
    ancestry: (repo, pair) => ancestry(at.get(repo), pair),
  };
}

function answered(ask: () => string | undefined): string | null {
  try {
    return ask() ?? null;
  } catch {
    return null;
  }
}

/** Whether `ancestor` comes before `commit` in `repository`. Either sha may be given by its first digits, as a `main-<sha>` folder names it. */
function ancestry(repository: MemoryRepository | undefined, { ancestor, commit }: { ancestor: string; commit: string }): Ancestry {
  const full = (given: string): string | undefined => [...(repository?.commits.keys() ?? [])].find((sha) => sha.startsWith(given));
  const [before, after] = [full(ancestor), full(commit)];
  if (repository === undefined || before === undefined || after === undefined) return "unknown";
  return repository.ancestors(after).has(before) ? "ancestor" : "not-ancestor";
}
