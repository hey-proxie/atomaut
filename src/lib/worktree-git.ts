/**
 * What git says about a worktree: the listing, whether its tree is clean, and whether its commits are on `origin/main`. Moved out of `prune-worktrees.ts`
 * (HEY-80), which re-exports these names, because row mode reads them and that file also reaches ticket mode: a change on the ticket side selected row mode's tests.
 * `defaultRun` is the one runner of the prune too: every file of `prune-worktrees/` takes it from here.
 *
 * @module
 */
import { execFileSync } from "node:child_process";

import { sandboxGitEnv } from "./git-env.ts";

export const defaultRun: (cmd: string, args: string[], opts: { cwd: string; }) => string = (cmd, args, opts): string =>
  execFileSync(cmd, args, { ...opts, env: sandboxGitEnv(), encoding: "utf8" });

/**
 * Whether `directory` is in a git repository. Any other failure of git is thrown: a repository that cannot be read must not pass for none.
 * @param directory where to ask
 */
export function isInRepository(directory: string): boolean {
  try {
    execFileSync("git", ["rev-parse", "--git-dir"], { cwd: directory, env: sandboxGitEnv(), encoding: "utf8", stdio: "pipe" });
    return true;
  } catch (error) {
    if (String((error as { stderr?: unknown }).stderr).includes("not a git repository")) return false;
    throw error;
  }
}

export type WorktreeEntry = { path: string, branch: string | null, detached: boolean };

/** Whether a tree is clean, and the untracked paths a removal must clear first. */
type Cleanliness = { clean: boolean | "unknown"; ignorable: string[]; };

export type MergeStatus = "merged" | "not-merged" | "unknown";

/** One entry of `git status`: its path, whether git does not track it, and whether it is only an intent to add (`git add -N`). */
export type StatusEntry = { path: string; untracked: boolean; intentToAdd: boolean; };

/**
 * The primary checkout of the repository `worktreePath` belongs to -- `git worktree list` always names it
 * first. `null` when git cannot say, which `unverifiedRecords` refuses on whenever there is anything to verify.
 *
 * @param worktreePath any checkout of the repository
 * @param deps what to run git with
 * @param deps.run runs one command
 */
export function primaryWorktreeOf(worktreePath: string, { run = defaultRun }: { run?: typeof defaultRun; } = {}): string | null {
  try {
    const porcelain = run("git", ["-C", worktreePath, "worktree", "list", "--porcelain"], { cwd: worktreePath });
    return parseWorktreeList(porcelain)[0]?.path ?? null;
  } catch {
    return null;
  }
}

/**
 * Parses `git worktree list --porcelain`'s block format. Pure, given the raw text -- the shape worker-
 * capture's own tests favour, tested directly against a fixture string with no git process involved.
 *
 * @param porcelain what git printed
 */
export function parseWorktreeList(porcelain: string): WorktreeEntry[] {
  return porcelain.split(/\n\n+/).flatMap(entryIn);
}

function entryIn(block: string): WorktreeEntry[] {
  const pathLine = /^worktree (.+)$/m.exec(block);
  if (!pathLine) return [];
  const branchLine = /^branch refs\/heads\/(.+)$/m.exec(block);
  return [{ path: pathLine[1], branch: branchLine ? branchLine[1] : null, detached: /^detached$/m.test(block) }];
}

/**
 * The same listing with what git's register says of each tree: its commit, its lock and whether git would prune it.
 * @param porcelain `git worktree list --porcelain`
 */
export function parseRegistrations(porcelain: string): { path: string; branch: string | null; head: string; locked: string | null; prunable: boolean; }[] {
  return porcelain.split(/\n\n+/).flatMap((block) => entryIn(block).map(({ path, branch }) => ({
    path, branch,
    head: /^HEAD (.+)$/m.exec(block)?.[1] ?? "",
    locked: /^locked(?: (.*))?$/m.exec(block)?.slice(1).join("") ?? null,
    prunable: /^prunable\b/m.test(block),
  })));
}

/**
 * Whether a worktree's working directory has no uncommitted changes -- exactly `git status --porcelain`,
 * nothing more. Deliberately NOT also checking for commits `origin/main` lacks: that is `mergeStatus`'s
 * question, asked once, so a worktree with a real unmerged commit but a clean `git status` (committed,
 * just not yet integrated) is not read as "clean" here and "unmerged" there -- the prune's `classify` requires BOTH
 * facts true to remove, so either check alone catches that case, and folding "ahead of origin/main" into
 * this function too would just be the same fact asked twice.
 *
 * TRISTATE for the same reason as `mergeStatus`: an unreadable working tree (permissions, a corrupted
 * index, the directory vanishing mid-run) must read as `"unknown"`, never as `false` -- collapsing "could
 * not check" into "dirty" is a safer-LOOKING default that still hides the same failure the prune exists
 * to stop hiding.
 *
 * #696: this takes no branch name. `git status` answers the same for a detached tree, which was once asserted dirty without being asked.
 *
 * @param worktreePath the tree
 * @param deps what to run git with
 * @param deps.run runs one command
 */
export function isWorkingTreeClean(worktreePath: string, deps: { run?: typeof defaultRun; } = {}): boolean | "unknown" {
  return cleanliness(worktreePath, deps).clean;
}

/**
 * `isWorkingTreeClean`'s answer PLUS the untracked paths that produced it -- because a verdict of
 * "removable" is worth nothing here unless the removal can then happen. `git worktree remove` runs its
 * OWN `git status` inside the tree and refuses on `?? node_modules` exactly as this predicate used to
 * (verified: `fatal: ... contains modified or untracked files, use --force to delete it`). `ignorable`
 * names the paths `pruneWorktrees` must clear first, so git's second guard stays ARMED rather than being
 * waved through with `--force`: anything that appears between the read and the removal still refuses.
 *
 * `ignorable` is EMPTY on every answer but a clean one reached through the authority, so the ordinary
 * path -- a tree git already reads as clean -- clears nothing and behaves exactly as before.
 *
 * WHAT THIS IS NOT: `--untracked-files=no`. An untracked path that today's `main` does not ignore is
 * still work, and still refuses; #220's unrecoverable case is a brand-new file nobody added, which no
 * ignore rule matches. A TRACKED modification refuses whatever else is in the tree, because a single
 * non-`??` entry ends the walk before the authority is asked at all.
 *
 * `--porcelain -z` rather than `--porcelain`: the LF form C-quotes a path containing a space or a
 * quote, and a quoted path is not the path `check-ignore` needs. A rename's second (original) field is
 * not `??`-prefixed, so it lands in the tracked count and the tree reads dirty -- which is correct.
 *
 * @param worktreePath the tree
 * @param deps what to run git with, and whose ignore rules decide
 * @param deps.run runs one command
 * @param deps.ignoreAuthority the checkout asked about untracked paths, or null for none
 */
export function cleanliness(worktreePath: string, { run = defaultRun, ignoreAuthority = null }: { run?: typeof defaultRun; ignoreAuthority?: string | null; } = {}): Cleanliness {
  return cleanlinessFrom(statusEntries(worktreePath, run), ignoreAuthority === null ? null : (path) => ignoredByAuthority(ignoreAuthority, path, { run }));
}

/**
 * `cleanliness` once git has answered: what the entries of a tree and the authority's ignore rules say about it.
 *
 * @param entries the entries of `git status` in the tree, or `"unknown"`
 * @param ignored whether the authority ignores one untracked path, or null when there is no authority
 */
export function cleanlinessFrom(entries: StatusEntry[] | "unknown", ignored: ((path: string) => boolean | "unknown") | null): Cleanliness {
  if (entries === "unknown") return { clean: "unknown", ignorable: [] };
  if (entries.length === 0) return { clean: true, ignorable: [] };
  const untracked = entries.filter((entry) => entry.untracked).map((entry) => entry.path);
  if (untracked.length !== entries.length || ignored === null) return { clean: false, ignorable: [] };
  return askedOfAuthority(ignored, untracked);
}

/**
 * The entries of `git status` in the tree, or `"unknown"` when it could not be asked.
 *
 * @param worktreePath the tree
 * @param run runs one command
 */
export function statusEntries(worktreePath: string, run: typeof defaultRun = defaultRun): StatusEntry[] | "unknown" {
  try {
    return run("git", ["status", "--porcelain", "-z"], { cwd: worktreePath }).split("\0").filter((entry) => entry !== "").map(statusEntry);
  } catch {
    return "unknown";
  }
}

const statusEntry = (line: string): StatusEntry => ({ path: line.slice(3), untracked: line.startsWith("?? "), intentToAdd: line.startsWith(" A ") });

/**
 * A tree whose only entries are untracked is clean when the authority ignores every one of them.
 *
 * @param ignored whether the authority ignores one path
 * @param untracked the tree's untracked paths
 */
function askedOfAuthority(ignored: (path: string) => boolean | "unknown", untracked: string[]): Cleanliness {
  for (const path of untracked) {
    const answer = ignored(path);
    if (answer !== true) return { clean: answer === "unknown" ? "unknown" : false, ignorable: [] };
  }
  return { clean: true, ignorable: untracked };
}

/**
 * #2012: WHOSE IGNORE RULES DECIDE, AND WHY THE TREE'S OWN ARE THE WRONG ONES.
 *
 * A linked worktree reads the `.gitignore` AT ITS OWN CHECKED-OUT COMMIT. #1983/#1994 widened this
 * repository's rule from `node_modules/` (a directory only) to `node_modules` (also a SYMLINK), and that
 * fix cannot reach a tree cut before it -- so `git status --porcelain` in 84 of the 128 worktrees the
 * first scheduled prune examined (2026-09-22) read exactly `?? node_modules`, and will read it at every
 * firing for as long as the tree exists. That is not a prune defect: the answer git gave was correct for
 * that tree. It is the wrong tree to have asked.
 *
 * So the PRIMARY checkout is asked instead -- `git check-ignore` run at today's `main`. The prune already
 * consults the primary for exactly this class of judgement (`unverifiedRecords` in `worktree-records.ts`
 * compares `runs/` records against it, #1373), so this is no new dependency.
 *
 * THE TRISTATE, from `mergeStatus`'s own shape: `check-ignore` exits 1 for its documented "no rule
 * matched" answer and 128 when it could not ask at all (a path outside the repository, an unreadable
 * authority). Reading "anything non-zero" as "not ignored" would be safe HERE -- it refuses -- and would
 * still be the collapse the prune exists to stop, so 128 is `"unknown"` and reaches the prune's INCONCLUSIVE.
 *
 * NOT `--no-index`, deliberately. Without it, a path the primary TRACKS reads as not-ignored even when a
 * rule also matches it, so a force-added file is refused rather than removed. The conservative arm is the
 * default arm.
 *
 * @param authorityPath the checkout whose ignore rules decide -- the primary, in every real call
 * @param path a path relative to the worktree root, as `git status --porcelain` printed it
 * @param deps what to run git with
 * @param deps.run runs one command
 */
export function ignoredByAuthority(authorityPath: string, path: string, { run = defaultRun }: { run?: typeof defaultRun; } = {}): boolean | "unknown" {
  try {
    run("git", ["check-ignore", "-q", "--", path], { cwd: authorityPath });
    return true;
  } catch (error) {
    return exitStatus(error) === 1 ? false : "unknown";
  }
}

/**
 * Whether `branch` is fully merged into `origin/main` -- so no commit on it is missing from history. A
 * branch that no longer exists at all (deleted since `git worktree list` last ran, or by another agent
 * moments ago) is treated as merged: nothing on it can be lost by removing a worktree pointing nowhere.
 *
 * TRISTATE, deliberately, not a boolean: `git merge-base --is-ancestor` exits 1 for its own documented
 * "not an ancestor" answer, and exits with anything ELSE (128, most commonly) when it could not even ask
 * the question -- `origin/main` missing, a corrupt ref, a repo mid-operation. Reading "anything non-zero"
 * as "not merged" is exactly the collapse measured in the incident `prune-worktrees.ts` documents;
 * `"unknown"` keeps that third state visible instead of guessing which of the other two it must be.
 *
 * A branch that is itself gone has nothing left to merge or lose.
 *
 * @param repoRoot the repository
 * @param branch the branch asked about
 * @param deps what to run git with
 * @param deps.run runs one command
 */
export function mergeStatus(repoRoot: string, branch: string, { run = defaultRun }: { run?: typeof defaultRun; } = {}): MergeStatus {
  if (!branchExists(repoRoot, branch, run)) return "merged";
  return ancestryOfMain(branch, repoRoot, run);
}

function branchExists(repoRoot: string, branch: string, run: typeof defaultRun): boolean {
  try {
    run("git", ["rev-parse", "--verify", `refs/heads/${branch}`], { cwd: repoRoot });
    return true;
  } catch {
    return false;
  }
}

/**
 * The merge status of a DETACHED worktree, asked of its HEAD commit rather than of a branch name.
 *
 * Identical in shape and in tristate to `mergeStatus`, and identical in what it refuses to guess: exit 1
 * is a real "not an ancestor", anything else is `"unknown"` and reaches the prune's INCONCLUSIVE. Asked in the
 * worktree itself, because `HEAD` means a different commit in every one.
 *
 * @param worktreePath the tree
 * @param deps what to run git with
 * @param deps.run runs one command
 */
export function detachedMergeStatus(worktreePath: string, { run = defaultRun }: { run?: typeof defaultRun; } = {}): MergeStatus {
  return ancestryOfMain("HEAD", worktreePath, run);
}

/**
 * The merge status of one commit, asked of the repository: for a tree whose folder cannot be asked.
 *
 * @param repoRoot the repository
 * @param commit the commit asked about
 * @param deps what to run git with
 * @param deps.run runs one command
 */
export function commitMergeStatus(repoRoot: string, commit: string, { run = defaultRun }: { run?: typeof defaultRun; } = {}): MergeStatus {
  return ancestryOfMain(commit, repoRoot, run);
}

/**
 * Whether `rev` is an ancestor of `origin/main`. Exit 1 is git's "no"; any other failure means it could not be asked.
 *
 * @param rev the commit or branch asked about
 * @param cwd where git reads it
 * @param run runs one command
 */
function ancestryOfMain(rev: string, cwd: string, run: typeof defaultRun): MergeStatus {
  try {
    run("git", ["merge-base", "--is-ancestor", rev, "origin/main"], { cwd });
    return "merged";
  } catch (error) {
    return exitStatus(error) === 1 ? "not-merged" : "unknown";
  }
}

const exitStatus = (error: unknown): number | undefined => (error as { status?: number; }).status;
