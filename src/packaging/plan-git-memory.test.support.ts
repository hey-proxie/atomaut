/**
 * Test support: `PlanGit` and `BenchGit` answered from a `MemoryRepository`, with no program started. `plan-git.e2e.test.ts` runs one list of cases against this and git.
 */
import { differing, filesOfTree, type MemoryRepository } from "../lib/memory-repository.test.support.ts";
import type { BenchGit } from "../../scripts/plan-git.ts";

/** The repository each folder is, the first and every clone of it. */
type Repositories = Map<string, MemoryRepository>;

/**
 * The stand-in over `repository`. A folder that is neither it nor a clone of it is refused.
 * @param repository the repository the checkout is
 */
export function memoryPlanGit(repository: MemoryRepository): BenchGit {
  const repositories: Repositories = new Map([[repository.dir, repository]]);
  const at = (dir: string): MemoryRepository => repositoryAt(repositories, dir);
  return { ...treeQuestions(at), ...historyQuestions(at), cloneInto: (root, clone) => void repositories.set(clone, at(root).cloneTo(clone)), checkoutDetached: (clone, head) => at(clone).detach(head) };
}

function repositoryAt(repositories: Repositories, dir: string): MemoryRepository {
  const found = repositories.get(dir);
  if (found === undefined) throw new Error(`git failed: fatal: not a git repository: ${dir}`);
  return found;
}

function treeQuestions(at: (dir: string) => MemoryRepository): Pick<BenchGit, "listedFiles" | "changedNames" | "untracked" | "pathsAt" | "textAt"> {
  const held = (root: string) => at(root).files("HEAD");
  const live = (root: string) => [...filesOfTree(at(root).dir).keys()];
  return {
    listedFiles: (root) => [...new Set([...held(root).keys(), ...live(root)])].sort(),
    changedNames: (root, base) => changedNames(at(root), base),
    untracked: (root) => live(root).filter((path) => !held(root).has(path)).sort(),
    pathsAt: (root, { rev, paths }) => paths.filter((path) => at(root).files(rev).has(path)),
    textAt: (root, rev, path) => textAt(at(root), rev, path),
  };
}

/** The paths git tracks, at `base` or now, whose text in `repository`'s working tree is not the one `base` held. */
function changedNames(repository: MemoryRepository, base: string): string[] {
  const [before, head] = [repository.files(base), repository.files("HEAD")];
  const after = new Map([...filesOfTree(repository.dir)].filter(([path]) => head.has(path) || before.has(path)));
  return differing(before, after);
}

function textAt(repository: MemoryRepository, rev: string, path: string): string {
  const text = repository.files(rev).get(path);
  if (text === undefined) throw new Error(`git show ${rev}:${path} failed: fatal: path '${path}' does not exist in '${rev}'`);
  return text;
}

type History = "mergeBase" | "commitOf" | "isCommit" | "firstParentLine" | "mergesSince" | "merges" | "namesBetween";

function historyQuestions(at: (dir: string) => MemoryRepository): Pick<BenchGit, History> {
  return {
    mergeBase: (root, { head, other }) => answered(() => at(root).mergeBase(head, other)),
    commitOf: (root, ref) => at(root).resolve(ref),
    isCommit: (root, ref) => answered(() => at(root).resolve(ref)) !== null,
    firstParentLine: (root, base) => firstParentLine(at(root), base),
    mergesSince: (root, { commit, base }) => mergesSince(at(root), commit, base),
    merges: (root, { base, count, skip }) => mergesOn(at(root), base).slice(skip, skip + count),
    namesBetween: (root, from, to) => differing(at(root).files(from), at(root).files(to)),
  };
}

function answered(ask: () => string): string | null {
  try {
    return ask();
  } catch {
    return null;
  }
}

/** `base` of `repository` and each first parent before it, newest first. */
function firstParentLine(repository: MemoryRepository, base: string): string[] {
  const line = [repository.resolve(base)];
  for (let parent = repository.commits.get(line[0])!.parents[0]; parent !== undefined; parent = repository.commits.get(parent)!.parents[0]) line.push(parent);
  return line;
}

const mergesOn = (repository: MemoryRepository, base: string): string[] => firstParentLine(repository, base).filter((sha) => repository.commits.get(sha)!.parents.length > 1);

function mergesSince(repository: MemoryRepository, commit: string, base: string): string[] {
  const before = repository.ancestors(repository.resolve(commit));
  return mergesOn(repository, base).filter((sha) => !before.has(sha)).reverse();
}
