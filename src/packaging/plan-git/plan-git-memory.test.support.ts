/**
 * Test support: `PlanGit` and `BenchGit` answered from a `MemoryRepository`, with no program started. `plan-git.e2e.test.ts` runs one list of cases against this and git.
 */
import type { BenchGit } from "../../../scripts/check-changed/plan-git.ts";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import { differing, filesOfTree, type MemoryRepository } from "../../lib/git/memory-repository.test.support.ts";
import { present } from "../../lib/present.ts";
import type { HistoryQuestion, Repositories, RepositoryAt, RepositoryQuestion } from "./plan-git-memory.test.support.types.ts";

/**
 * The stand-in over `repository`. A folder that is neither it nor a clone of it is refused.
 * @param repository the repository the checkout is
 */
export function memoryPlanGit(repository: MemoryRepository): BenchGit {
  const repositories: Repositories = new Map([[repository.dir, repository]]);
  const at = (directory: string): MemoryRepository => repositoryAt(repositories, directory);
  return { ...treeQuestions(at), ...historyQuestions(at), cloneInto: (root, clone) => void repositories.set(clone, at(root).cloneTo(clone)), checkoutDetached: (clone, head) => at(clone).detach(head) };
}

function repositoryAt(repositories: Repositories, directory: string): MemoryRepository {
  const found = repositories.get(directory);
  if (found === undefined) throw new Error(`git failed: fatal: not a git repository: ${directory}`);
  return found;
}

function treeQuestions(at: RepositoryAt): Pick<BenchGit, "listedFiles" | "changedNames" | "untracked" | "pathsAt" | "textAt"> {
  const held = (root: string) => at(root).files("HEAD");
  const live = (root: string) => filesOfTree(at(root).dir).keys().toArray();
  return {
    listedFiles: (root) => [...new Set([...held(root).keys(), ...live(root)])].toSorted(compareCodeUnits),
    changedNames: (root, base) => changedNames(at(root), base),
    untracked: (root) => live(root).filter((path) => !held(root).has(path)).toSorted(compareCodeUnits),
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

function historyQuestions(at: RepositoryAt): Pick<BenchGit, HistoryQuestion> {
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

function answered(ask: RepositoryQuestion): string | null {
  try {
    return ask();
  } catch {
    return null;
  }
}

/** `base` of `repository` and each first parent before it, newest first. */
function firstParentLine(repository: MemoryRepository, base: string): string[] {
  const line = [repository.resolve(base)];
  for (let parent = present(repository.commits.get(line[0]), "the commit at the start of the line").parents[0]; parent !== undefined; parent = present(repository.commits.get(parent), "the parent commit on the first-parent line").parents[0]) line.push(parent);
  return line;
}

const mergesOn = (repository: MemoryRepository, base: string): string[] => firstParentLine(repository, base).filter((sha) => present(repository.commits.get(sha), "the commit with the given sha").parents.length > 1);

function mergesSince(repository: MemoryRepository, commit: string, base: string): string[] {
  const before = repository.ancestors(repository.resolve(commit));
  return mergesOn(repository, base).filter((sha) => !before.has(sha)).toReversed();
}
