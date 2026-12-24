/**
 * The registrations whose folder is gone (HEY-364): a tree git still lists and nothing stands at has nothing to lose, so its registration is taken away, once its detached commit is pinned.
 */
import { statSync } from "node:fs";
import { isPrimaryWorktree } from "../lib/primary-worktree.ts";
import { pinDetachedHead } from "./salvage-pins.ts";
import type { PruneReport, ReportedWorktree } from "./prune-types.ts";
import type { Registration, WorktreeGit } from "./worktree-git.ts";

/** The reason a registration is locked with while git prunes the others, and unlocked right after. */
const SHIELD_REASON = "prune-worktrees: its folder stands, so this prune leaves it";

type Take = { git: WorktreeGit; now: number; dryRun: boolean; report: PruneReport; };

/**
 * Takes away the registration of every worktree whose folder is gone, or says what would be in a dry run, and puts each in `report`: taken, held by its lock, or kept with the reason.
 *
 * @param take git, the clock, whether this is a listing, and the report
 */
export function takeGoneRegistrations(take: Take): void {
  const gone = take.git.registrations().filter(({ path }) => !isPrimaryWorktree(path) && folderIsGone(path));
  const open = gone.filter((registration) => !heldByLock(registration, take.report));
  if (open.length === 0) return;
  if (take.dryRun) { take.report.gone.push(...open.map(reportedAs)); return; }
  const pinned = pinnedBeforeTaking(open, take);
  if (pinned !== null) takeAway(pinned, take);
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
  if (locked === null) return false;
  const why = locked === "" ? "no reason given" : locked;
  report.held.push({ path, branch, reason: `its folder is gone, and git keeps its registration because it is locked (${why})` });
  return true;
}

const reportedAs = ({ path, branch }: Registration): ReportedWorktree => ({ path, branch });

/** Each of the `open` trees as `take` reports it, its detached commit pinned where `origin/main` is not known to hold it; `null`, with every one reported kept, when a pin cannot be trusted. */
function pinnedBeforeTaking(open: Registration[], take: Take): ReportedWorktree[] | null {
  const answers = open.map((registration) => ({ registration, answer: withPin(registration, take) }));
  const untrusted = answers.flatMap(({ registration, answer }) => ("reason" in answer ? [`${registration.path}: ${answer.reason}`] : []));
  if (untrusted.length > 0) return keep(take.report, open.map(reportedAs), untrusted[0]);
  return answers.flatMap(({ answer }) => ("reason" in answer ? [] : [answer]));
}

function withPin({ path, branch, head }: Registration, { git, now }: Take): ReportedWorktree | { reason: string; } {
  if (branch !== null || git.commitMergeStatus(head) === "merged") return { path, branch };
  const pin = pinDetachedHead(path, head, { git, now });
  return "reason" in pin ? pin : { path, branch, salvaged: [pin.ref] };
}

/** Runs the prune of `git` and puts in `report`, from a second reading of the register, which of `pinned` went. */
function takeAway(pinned: ReportedWorktree[], { git, report }: Take): void {
  try {
    reportWhatWent(pinned, git, report);
  } catch (cause) {
    keep(report, pinned, onOneLine(cause));
  }
}

function reportWhatWent(pinned: ReportedWorktree[], git: WorktreeGit, report: PruneReport): void {
  pruneShielded(git);
  const left = new Set(git.registrations().map(({ path }) => path));
  report.gone.push(...pinned.filter(({ path }) => !left.has(path)));
  keep(report, pinned.filter(({ path }) => left.has(path)), "git's prune left it");
}

const onOneLine = (cause: unknown): string => (cause instanceof Error ? cause.message : String(cause)).replace(/\s+/g, " ").trim();

/** The prune of `git` also takes a tree whose folder stands but has lost its `.git` file, so each of those is locked while it runs. A lock git refuses throws before anything is pruned. */
function pruneShielded(git: WorktreeGit): void {
  const standing = git.registrations().filter(({ path, prunable }) => prunable && !folderIsGone(path)).map(({ path }) => path);
  const locked: string[] = [];
  try {
    lockThenPrune(git, standing, locked);
  } finally {
    for (const path of locked) git.unlockTree(path);
  }
}

/** Locks each of the `standing` trees of `git`, adding it to `locked` once it is, so the caller unlocks exactly those, and then prunes. */
function lockThenPrune(git: WorktreeGit, standing: string[], locked: string[]): void {
  for (const path of standing) locked.push(lock(git, path));
  git.pruneRegistrations();
}

function lock(git: WorktreeGit, path: string): string {
  git.lockTree(path, SHIELD_REASON);
  return path;
}

function keep(report: PruneReport, trees: ReportedWorktree[], reason: string): null {
  report.goneKept.push(...trees.map((tree) => ({ ...tree, reason })));
  return null;
}
