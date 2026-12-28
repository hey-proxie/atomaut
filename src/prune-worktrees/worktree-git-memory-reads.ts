/**
 * TEST SUPPORT: the questions of `WorktreeGit`, answered from the in-memory data.
 */
import type { MergeStatus } from "../lib/git/worktree-git.types.ts";
import { present } from "../lib/present.ts";
import type { LineChanges, MemoryState, MemoryTree, RepositoryReads, TreeReads } from "./index.types.ts";
import type { TreeRead } from "./worktree-git-memory-reads.types.ts";
import { ancestorsOf, filesAt, headOf, isIgnoredByRules, isUnlinked, MAIN, standingTree } from "./worktree-git-memory-state.ts";

export function memoryReads(state: MemoryState): RepositoryReads & TreeReads {
  return { ...repositoryReads(state), ...registerReads(state), ...statusReads(state), ...headReads(state) };
}

function registerReads(state: MemoryState): Pick<RepositoryReads, "registrations" | "commitMergeStatus"> {
  return {
    registrations: () => state.trees.values().map((tree) => ({
      path: tree.path, branch: tree.branch, head: headOf(state, tree) ?? "", locked: tree.locked ?? null,
      prunable: tree.locked === undefined && isUnlinked(state, tree),
    })).toArray(),
    commitMergeStatus: (commit) => mergedInto(state, commit),
  };
}

function repositoryReads(state: MemoryState): Omit<RepositoryReads, "registrations" | "commitMergeStatus"> {
  return {
    worktrees: () => state.trees.values().map(({ path, branch }) => ({ path, branch, detached: branch === null })).toArray(),
    mainLine: () => mainLine(state),
    branchMergeStatus: (branch) => branchMergeStatus(state, branch),
    equivalentOnMain: (branch) => equivalentOnMain(state, branch),
    commitsAhead: (branch) => counted(commitsBeyondMain(state, branch)),
    ignoredState: (authority, path) => (state.trees.has(authority) && !path.startsWith("..") ? isIgnoredByRules(state, path) : "unknown"),
  };
}

const counted = (commits: string[] | "unknown"): number | "unknown" => (commits === "unknown" ? "unknown" : commits.length);

function branchMergeStatus(state: MemoryState, branch: string): MergeStatus {
  const tip = state.refs.get(`refs/heads/${branch}`);
  return tip === undefined ? "merged" : mergedInto(state, tip);
}

function mergedInto(state: MemoryState, commit: string | undefined): MergeStatus {
  const main = state.refs.get(MAIN);
  if (main === undefined || commit === undefined) return "unknown";
  return ancestorsOf(state, main).has(commit) ? "merged" : "not-merged";
}

function mainLine(state: MemoryState): Set<string> | null {
  const line = new Set<string>();
  for (let sha = state.refs.get(MAIN); sha !== undefined; sha = state.commits.get(sha)?.parents[0]) line.add(sha);
  return line.size === 0 ? null : line;
}

function commitsBeyondMain(state: MemoryState, branch: string): string[] | "unknown" {
  const [tip, main] = [state.refs.get(`refs/heads/${branch}`), state.refs.get(MAIN)];
  if (tip === undefined || main === undefined) return "unknown";
  const onMain = ancestorsOf(state, main);
  return [...ancestorsOf(state, tip)].filter((sha) => !onMain.has(sha));
}

function equivalentOnMain(state: MemoryState, branch: string): boolean[] | "unknown" {
  const [ahead, main] = [commitsBeyondMain(state, branch), state.refs.get(MAIN)];
  if (ahead === "unknown" || main === undefined) return "unknown";
  const upstream = new Set([...ancestorsOf(state, main)].map((sha) => patchOf(state, sha)));
  return ahead.map((sha) => upstream.has(patchOf(state, sha)));
}

const patchOf = (state: MemoryState, sha: string): string => present(state.commits.get(sha), "the commit reached from a ref").patch;

function statusReads(state: MemoryState): Pick<TreeReads, "statusOf" | "changedFileCount" | "lineChanges"> {
  const asked = <T>(path: string, answer: TreeRead<T>): T | "unknown" => {
    const tree = standingTree(state, path);
    return tree === undefined ? "unknown" : answer(tree);
  };
  return {
    statusOf: (path) => asked(path, (tree) => tree.changes.entries().map(([file, { untracked, intentToAdd }]) => ({ path: file, untracked, intentToAdd })).toArray()),
    changedFileCount: (path) => asked(path, (tree) => tree.changes.values().filter((change) => !change.untracked).toArray().length),
    lineChanges: (path) => asked(path, (tree) => linesChanged(state, tree)),
  };
}

function linesChanged(state: MemoryState, tree: MemoryTree): LineChanges {
  const committed = filesAt(state, headOf(state, tree));
  const each = [...tree.changes].filter(([, change]) => !change.untracked)
    .map(([file, change]) => [linesOf(committed[file] ?? ""), linesOf(change.content)]);
  return {
    insertions: each.reduce((total, [before, after]) => total + after.filter((line) => !before.includes(line)).length, 0),
    deletions: each.reduce((total, [before, after]) => total + before.filter((line) => !after.includes(line)).length, 0),
  };
}

const linesOf = (content: string): string[] => content.split("\n").slice(0, -1);

function headReads(state: MemoryState): Pick<TreeReads, "headMergeStatus" | "gitDirOf" | "branchState" | "headSha"> {
  const headAt = (path: string): string | undefined => {
    const tree = standingTree(state, path);
    return tree === undefined ? undefined : headOf(state, tree);
  };
  return {
    headMergeStatus: (path) => mergedInto(state, headAt(path)),
    gitDirOf: (path) => standingTree(state, path)?.gitDir ?? "unknown",
    branchState: (path) => branchStateOf(standingTree(state, path)),
    headSha: (path) => headAt(path) ?? "unknown",
  };
}

const branchStateOf = (tree: MemoryTree | undefined): boolean | "unknown" => (tree === undefined ? "unknown" : tree.branch !== null);
