/**
 * `WorktreeGit` asked of git: the only file of the prune that runs it. Every argument and every parse of git's output is here, or in `lib/worktree-git.ts`
 * where row mode asks the same question.
 */
import { commitMergeStatus, defaultRun, detachedMergeStatus, ignoredByAuthority, mergeStatus, parseRegistrations, parseWorktreeList, statusEntries } from "../lib/worktree-git.ts";
import type { LineChanges, PinnedRef, RepositoryReads, TreeActs, TreeReads, WorktreeGit } from "./worktree-git.ts";

type Run = typeof defaultRun;

/** A salvage commit is authored by the tool, so a host with no git identity configured can still make one and the author names its origin. */
const SALVAGE_IDENTITY = ["-c", "user.name=prune-worktrees", "-c", "user.email=prune-worktrees@localhost"];

/**
 * The answers of git about the repository at `repoRoot`.
 *
 * @param repoRoot the repository whose worktrees, refs and `origin/main` are asked about
 * @param run runs one command
 */
export function cliWorktreeGit(repoRoot: string, run: Run = defaultRun): WorktreeGit {
  return {
    ...listingReads(repoRoot, run), ...historyReads(repoRoot, run), ...statusReads(run), ...headReads(run),
    ...commitActs(repoRoot, run), ...salvageActs(repoRoot, run), ...treeActs(repoRoot, run), ...registerActs(repoRoot, run),
  };
}

function listingReads(repoRoot: string, run: Run): Pick<RepositoryReads, "worktrees" | "registrations" | "mainLine" | "isIgnoredBy"> {
  const listed = () => run("git", ["worktree", "list", "--porcelain"], { cwd: repoRoot });
  return {
    worktrees: () => parseWorktreeList(listed()),
    registrations: () => parseRegistrations(listed()),
    mainLine: () => answered(() => commitSet(run("git", ["rev-list", "--first-parent", "origin/main"], { cwd: repoRoot })), null),
    isIgnoredBy: (authority, path) => ignoredByAuthority(authority, path, { run }),
  };
}

function historyReads(repoRoot: string, run: Run): Pick<RepositoryReads, "branchMergeStatus" | "commitMergeStatus" | "equivalentOnMain" | "commitsAhead"> {
  return {
    commitMergeStatus: (commit) => commitMergeStatus(repoRoot, commit, { run }),
    branchMergeStatus: (branch) => mergeStatus(repoRoot, branch, { run }),
    equivalentOnMain: (branch) => answered(() => cherryLines(run("git", ["cherry", "origin/main", branch], { cwd: repoRoot })), "unknown"),
    commitsAhead: (branch) => answered(() => countIn(run("git", ["rev-list", "--count", `origin/main..${branch}`], { cwd: repoRoot })), "unknown"),
  };
}

function statusReads(run: Run): Pick<TreeReads, "statusOf" | "changedFileCount" | "lineChanges"> {
  return {
    statusOf: (tree) => statusEntries(tree, run),
    changedFileCount: (tree) => answered(() => trackedLines(run("git", ["status", "--porcelain"], { cwd: tree })), "unknown"),
    lineChanges: (tree) => answered(() => shortstatCounts(run("git", ["diff", "--shortstat", "HEAD"], { cwd: tree })), "unknown"),
  };
}

function headReads(run: Run): Pick<TreeReads, "headMergeStatus" | "gitDirOf" | "hasBranch" | "headSha"> {
  const revParse = (tree: string, args: string[]) => answered(() => run("git", ["rev-parse", ...args], { cwd: tree }).trim(), "");
  return {
    headMergeStatus: (tree) => detachedMergeStatus(tree, { run }),
    gitDirOf: (tree) => revParse(tree, ["--absolute-git-dir"]) || "unknown",
    hasBranch: (tree) => branchNamed(revParse(tree, ["--abbrev-ref", "HEAD"])),
    headSha: (tree) => revParse(tree, ["HEAD"]) || "unknown",
  };
}

function commitActs(repoRoot: string, run: Run): Pick<TreeActs, "commitOfHead" | "commitOfRef" | "treeOf"> {
  const commitAt = (cwd: string, rev: string) => run("git", ["rev-parse", "--verify", "--quiet", `${rev}^{commit}`], { cwd }).trim();
  return {
    commitOfHead: (tree) => commitAt(tree, "HEAD"),
    commitOfRef: (rev) => commitAt(repoRoot, rev),
    treeOf: (commit) => run("git", ["rev-parse", "--verify", `${commit}^{tree}`], { cwd: repoRoot }).trim(),
  };
}

function salvageActs(repoRoot: string, run: Run): Pick<TreeActs, "refsMatching" | "stashCreate" | "createRef" | "equalsCommit"> {
  return {
    refsMatching: (pattern) => pinnedRefs(run("git", ["for-each-ref", "--format=%(refname) %(objectname) %(tree) %(parent)", pattern], { cwd: repoRoot })),
    stashCreate: (tree) => run("git", [...SALVAGE_IDENTITY, "stash", "create"], { cwd: tree }).trim(),
    createRef: (ref, commit) => {
      run("git", ["check-ref-format", ref], { cwd: repoRoot });
      run("git", ["update-ref", ref, commit, ""], { cwd: repoRoot });
    },
    equalsCommit: (tree, commit) => answered(() => { run("git", ["diff", "--quiet", commit], { cwd: tree }); return true; }, false),
  };
}

function treeActs(repoRoot: string, run: Run): Pick<TreeActs, "resetToHead" | "cleanPaths" | "removeTree"> {
  return {
    resetToHead: (tree) => { run("git", ["reset", "--hard", "--quiet", "HEAD"], { cwd: tree }); },
    cleanPaths: (tree, paths) => { run("git", ["clean", "-fdx", "--", ...paths], { cwd: tree }); },
    removeTree: (path) => { run("git", ["worktree", "remove", path], { cwd: repoRoot }); },
  };
}

function registerActs(repoRoot: string, run: Run): Pick<TreeActs, "pruneRegistrations" | "lockTree" | "unlockTree"> {
  return {
    pruneRegistrations: () => { run("git", ["worktree", "prune"], { cwd: repoRoot }); },
    lockTree: (path, reason) => { run("git", ["worktree", "lock", "--reason", reason, path], { cwd: repoRoot }); },
    unlockTree: (path) => { run("git", ["worktree", "unlock", path], { cwd: repoRoot }); },
  };
}

/** What `ask` returns, or `failed` when git could not be asked. */
function answered<T, F>(ask: () => T, failed: F): T | F {
  try {
    return ask();
  } catch {
    return failed;
  }
}

const nonBlankLines = (out: string): string[] => out.split("\n").filter((line) => line.trim() !== "");

const commitSet = (out: string): Set<string> => new Set(nonBlankLines(out).map((line) => line.trim()));

/** `git cherry`, whose text is `out`, prefixes each commit `-` (its patch is already upstream) or `+` (genuinely new). */
const cherryLines = (out: string): boolean[] => nonBlankLines(out).map((line) => line.startsWith("-"));

function countIn(out: string): number | "unknown" {
  const count = Number(out.trim());
  return Number.isInteger(count) ? count : "unknown";
}

const trackedLines = (out: string): number => nonBlankLines(out).filter((line) => !line.startsWith("??")).length;

function shortstatCounts(out: string): LineChanges {
  return { insertions: Number(/(\d+) insertion/.exec(out)?.[1] ?? 0), deletions: Number(/(\d+) deletion/.exec(out)?.[1] ?? 0) };
}

/** `rev-parse --abbrev-ref HEAD` prints `HEAD` for a detached checkout and the branch `name` otherwise; nothing at all is an unanswered question. */
const branchNamed = (name: string): boolean | "unknown" => (name === "" ? "unknown" : name !== "HEAD");

function pinnedRefs(out: string): PinnedRef[] {
  return nonBlankLines(out).map((line) => {
    const [ref, commit, tree, parent] = line.split(" ");
    return { ref, commit, tree, parent };
  });
}
