/**
 * The registrations whose folder is gone (HEY-364): a tree git still lists and nothing stands at has nothing left on disk, so its registration is taken away, once its detached commit and what its index stages are pinned.
 */
import { statSync } from "node:fs";
import { isPrimaryWorktree } from "../lib/primary-worktree.ts";
import { pinDetachedHead, pinStagedIndex } from "./salvage-pins.ts";
import type { PruneReport, ReportedWorktree } from "./prune-types.ts";
import type { Registration, WorktreeGit } from "./worktree-git.ts";

/** The reason a registration is locked with while git prunes the others. A lock that says it on a gone folder was left by a run that died, and holds nothing. */
const SHIELD_REASON = "prune-worktrees: its folder stands, so this prune leaves it";

type Take = { git: WorktreeGit; now: number; dryRun: boolean; report: PruneReport; };

/**
 * Takes away the registration of every worktree whose folder is gone, or says what would be in a dry run, and puts each in `report`: taken, held by its lock, or kept with the reason.
 *
 * @param take git, the clock, whether this is a listing, and the report
 */
export function takeGoneRegistrations(take: Take): void {
  const gone = take.git.registrations().filter(({ path }) => !isPrimaryWorktree(path) && folderIsGone(path));
  const unlocked = gone.filter((registration) => !heldByLock(registration, take.report));
  if (take.dryRun) { take.report.gone.push(...unlocked.map(reportedAs)); return; }
  const pinned = pinnedBeforeTaking(unlocked, take);
  if (pinned.length > 0) takeAway(pinned, unlocked, take);
}

/**
 * Whether nothing stands at `path`. Only "no such entry" says so: a folder that cannot be asked about may stand, and is judged as one that does.
 *
 * @param path a worktree's folder
 */
export function folderIsGone(path: string): boolean {
  try {
    statSync(path);
    return false;
  } catch (error) {
    return (error as { code?: unknown }).code === "ENOENT";
  }
}

function heldByLock({ path, branch, locked }: Registration, report: PruneReport): boolean {
  if (locked === null || locked === SHIELD_REASON) return false;
  const why = locked === "" ? "no reason given" : locked;
  report.held.push({ path, branch, reason: `its folder is gone, and git keeps its registration because it is locked (${why})` });
  return true;
}

const reportedAs = ({ path, branch }: Registration): ReportedWorktree => ({ path, branch });

/** Each of the `unlocked` trees whose work `take` could pin, as the report names it; one it could not is reported kept, with why. */
function pinnedBeforeTaking(unlocked: Registration[], take: Take): ReportedWorktree[] {
  return unlocked.flatMap((registration) => {
    const answer = withPins(registration, take);
    if ("path" in answer) return [answer];
    keep(take.report, [reportedAs(registration)], answer.reason);
    return [];
  });
}

function withPins(registration: Registration, take: Take): ReportedWorktree | { reason: string; } {
  const { path, branch } = registration;
  const commit = pinnedCommit(registration, take);
  if ("reason" in commit) return commit;
  const staged = pinStagedIndex(path, registration.head, take);
  if ("reason" in staged) return staged;
  const refs = [commit.ref, staged.ref].filter((ref) => ref !== null);
  return refs.length === 0 ? { path, branch } : { path, branch, salvaged: refs };
}

/** The ref a detached commit is pinned at when `origin/main` is not known to hold it: the `head` of the tree at `path`, asked of `git` and named with `now`. `null` for that `branch`ed or merged tree, which needs none. */
function pinnedCommit({ path, branch, head }: Registration, { git, now }: Take): { ref: string | null; } | { reason: string; } {
  if (branch !== null || git.commitMergeStatus(head) === "merged") return { ref: null };
  return pinDetachedHead(path, head, { git, now });
}

/** Runs the prune of `git` and puts in `report`, from a second reading of the register, which of `pinned` went. A lock an earlier run left on one of the `unlocked` trees being taken comes off first. */
function takeAway(pinned: ReportedWorktree[], unlocked: Registration[], { git, report }: Take): void {
  try {
    unlockLeftovers(unlocked, pinned, git);
    reportWhatWent(pinned, git, report);
  } catch (cause) {
    keep(report, pinned, onOneLine(cause));
  }
}

function unlockLeftovers(unlocked: Registration[], pinned: ReportedWorktree[], git: WorktreeGit): void {
  const taking = new Set(pinned.map(({ path }) => path));
  for (const { path } of unlocked.filter((each) => each.locked === SHIELD_REASON && taking.has(each.path))) unlock(git, path);
}

function reportWhatWent(pinned: ReportedWorktree[], git: WorktreeGit, report: PruneReport): void {
  pruneShielded(git, new Set(pinned.map(({ path }) => path)));
  const left = new Set(git.registrations().map(({ path }) => path));
  report.gone.push(...pinned.filter(({ path }) => !left.has(path)));
  keep(report, pinned.filter(({ path }) => left.has(path)), "git's prune left it");
}

const onOneLine = (cause: unknown): string => (cause instanceof Error ? cause.message : String(cause)).replace(/\s+/g, " ").trim();

/**
 * `git worktree prune` takes every prunable tree of `git`, so each one not in `taking` is locked while it runs: a folder that stands but has lost its `.git` file, one
 * that could not be pinned, and one that went since the register was read. A lock git refuses throws before anything is pruned.
 */
function pruneShielded(git: WorktreeGit, taking: ReadonlySet<string>): void {
  const spared = git.registrations().filter(({ path, prunable }) => prunable && !taking.has(path)).map(({ path }) => path);
  const locked: string[] = [];
  try {
    lockThenPrune(git, spared, locked);
  } finally {
    for (const path of locked) unlock(git, path);
  }
}

/** Locks each of the `spared` trees of `git`, adding it to `locked` once it is, so the caller unlocks exactly those, and then prunes. */
function lockThenPrune(git: WorktreeGit, spared: string[], locked: string[]): void {
  for (const path of spared) locked.push(lock(git, path));
  git.pruneRegistrations();
}

function lock(git: WorktreeGit, path: string): string {
  git.lockTree(path, SHIELD_REASON);
  return path;
}

/** Takes the lock of `git` off `path`. One that stays is no failure of this run: its reason marks it as the prune's own, and a later run takes it off. */
function unlock(git: WorktreeGit, path: string): void {
  try {
    git.unlockTree(path);
  } catch {
    process.stderr.write(`could not take the prune's own lock off ${path}\n`);
  }
}

function keep(report: PruneReport, trees: ReportedWorktree[], reason: string): void {
  report.goneKept.push(...trees.map((tree) => ({ ...tree, reason })));
}
