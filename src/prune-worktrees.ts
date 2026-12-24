// @ts-check
// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: remove fully-merged, clean linked worktrees, and name every other one as dirty
/**
 * Imports are relative, not package specifiers, so this file loads before `pnpm install`, where a package specifier fails.
 */
import { statSync } from "node:fs";
import { isPrimaryWorktree } from "./lib/primary-worktree.ts";
import { OPEN_PR_HOLD_FLAG } from "./lib/open-pr-hold-flag.ts";
import { cleanliness, detachedMergeStatus, ignoredByAuthority, isWorkingTreeClean, mergeStatus, parseWorktreeList, primaryWorktreeOf, type WorktreeEntry } from "./lib/worktree-git.ts";
import { listRecordFiles, RECORDS_DIR, sha256OfFile, unverifiedRecords } from "./lib/worktree-records.ts";
import { claimRefusal, recordRemoval, rowsClosed } from "./worktree-removal.ts";
import type { TicketHold } from "./ticket-mode/worktree-hold.ts";
import { MAX_REMOVALS_PER_RUN, PAUSE_BETWEEN_REMOVALS_MS } from "./prune-worktrees/prune-limits.ts";
import type { OpenPulls, PruneContext, PruneReport, Recovery, ReportedWorktree } from "./prune-worktrees/prune-types.ts";
import { assessWorktree, classify } from "./prune-worktrees/worktree-verdicts.ts";
import { recoveryFor, recoveryNote } from "./prune-worktrees/dirty-recovery.ts";
import { defaultRun } from "./lib/worktree-git.ts";
import { execFileSync } from "node:child_process";
import { sandboxGitEnv } from "./lib/git-env.ts";
import { heldUnlessReleased, mainLineCommits } from "./prune-worktrees/owner-holds.ts";
import { listOpenPulls, openPrHold } from "./prune-worktrees/open-pr-holds.ts";
import { claimThenRemove } from "./prune-worktrees/removal-and-log.ts";
import { ticketHoldFrom, openPrHoldOn } from "./prune-worktrees/run-settings.ts";
import { formatStranded, strandedWork } from "./prune-worktrees/stranded-report.ts";
import { formatAppliedReport, formatDryRunReport } from "./prune-worktrees/report-text.ts";

/**
 * A synchronous sleep: the whole tool is synchronous, and the pause is the point of the run's shape.
 *
 * @param ms the pause in milliseconds
 */
const sleep: (ms: number) => void = (ms): void => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); };

export { isPrimaryWorktree, OPEN_PR_HOLD_FLAG };
export { cleanliness, detachedMergeStatus, ignoredByAuthority, isWorkingTreeClean, mergeStatus, parseWorktreeList, primaryWorktreeOf, type WorktreeEntry };
export { listRecordFiles, RECORDS_DIR, sha256OfFile, unverifiedRecords };
export { ACTIVITY_WINDOW_MS, CLOSED_ROW_RELEASE_AGE_MS, MAX_REMOVALS_PER_RUN, PAUSE_BETWEEN_REMOVALS_MS, PULL_LIST_LIMIT } from "./prune-worktrees/prune-limits.ts";
export { SALVAGE_REF_PREFIX, salvageTracked } from "./prune-worktrees/salvage-pins.ts";
export { recoveryFor, trackedStatus } from "./prune-worktrees/dirty-recovery.ts";
export { deliveredOwnCommit, hasOwnBranch, heldByOwner, mainLineCommits } from "./prune-worktrees/owner-holds.ts";
export { listOpenPulls } from "./prune-worktrees/open-pr-holds.ts";
export { recentGitActivity } from "./prune-worktrees/git-activity.ts";
export { classify, isContentMerged } from "./prune-worktrees/worktree-verdicts.ts";
export { openPrHoldOn, ticketHoldFrom } from "./prune-worktrees/run-settings.ts";
export { commitsNotOnMain, formatStranded, strandedWork, trackedChanges } from "./prune-worktrees/stranded-report.ts";
export { formatAppliedReport, formatDryRunReport } from "./prune-worktrees/report-text.ts";
export type { OpenPulls, PruneContext, PruneReport, Recovery, RecoveryVerdict, ReportedWorktree, StrandedWorktree, WorktreeAssessment } from "./prune-worktrees/prune-types.ts";


/**
 * Which `PruneReport` bucket a `classify` verdict other than `"remove"` lands in.
 * @type {Record<"dirty" | "cherry-picked" | "inconclusive" | "active",
 *   "dirty" | "cherryPicked" | "inconclusive" | "active">}
 */
const VERDICT_BUCKET: Record<"dirty" | "cherry-picked" | "inconclusive" | "active", "dirty" | "cherryPicked" | "inconclusive" | "active"> = {
  active: "active", "cherry-picked": "cherryPicked", inconclusive: "inconclusive", dirty: "dirty",
};


/**
 * The default is the listing: a dry run unless `--apply` is passed, because a command whose name reads as a report is one somebody runs to look.
 * The stranded-work report prints on every run, `--apply` included, because a refusal nobody reads protects nothing.
 * Outside a repository it says so and ends well: the hourly unit's first pass starts in the installed tool's directory, which is a repository on some hosts only.
 */
async function main() {
  refuseUnknownFlags(["--apply"],
    { entry: import.meta.url, command: "node packages/agent-org/src/prune-worktrees.ts" });
  const dryRun = !process.argv.includes("--apply");
  const root = rootOf(process.argv);
  if (isInRepository(root)) return pruneAndReport(root, dryRun);
  process.stdout.write(`${root} is not a git repository: it has no worktrees to prune\n`);
}

/** Prunes the worktrees of the repository at `root`, or lists what would go in a `dryRun`, and prints both reports. */
async function pruneAndReport(root: string, dryRun: boolean): Promise<void> {
  const tickets = await ticketHoldFrom();
  const report = pruneWorktrees(root, { dryRun, maxRemovals: MAX_REMOVALS_PER_RUN, pauseMs: PAUSE_BETWEEN_REMOVALS_MS, removeByRef: true, holdOpenPr: await openPrHoldOn(), ticketHold: tickets.hold });
  process.stdout.write((dryRun ? formatDryRunReport(report) : formatAppliedReport(report)) + "\n");
  if (tickets.notice !== null) process.stdout.write(`${tickets.notice}\n`);
  process.stdout.write(`\n${formatStranded(strandedWork(root))}\n`);
}

/** Whether `directory` is in a git repository. Any other failure of git is thrown: a repository that cannot be read must not pass for none. */
function isInRepository(directory: string): boolean {
  try {
    execFileSync("git", ["rev-parse", "--git-dir"], { cwd: directory, env: sandboxGitEnv(), encoding: "utf8", stdio: "pipe" });
    return true;
  } catch (error) {
    if (String((error as { stderr?: unknown }).stderr).includes("not a git repository")) return false;
    throw error;
  }
}

/** The directory the prune walks from: the positional argument in `argv` when it names a directory, and where the process is otherwise. */
function rootOf(argv: string[]): string {
  const repoRoot = argv.slice(2).find((a) => !a.startsWith("--")) ?? process.cwd();
  return statSync(repoRoot).isDirectory() ? repoRoot : process.cwd();
}


/**
 * The whole flow: list, classify, remove the clean+merged, name the rest, never touch the primary.
 * The primary checkout is never removed: it drives the fleet, and `isPrimaryWorktree` recognises it by structure, not by path.
 *
 * @param repoRoot the repository whose `git worktree list` is authoritative
 * @param [deps] `dryRun` skips the removal
 *   and nothing else -- same walk, same predicate, same buckets, so the listing is the tool's own answer
 *   rather than a second one. `hash` reads a `runs/` record's sha256 (#1373). `claim` reads the ROW's claim
 *   (#2782) and `record` writes the removal's log line. `rowsClosed` reads whether the rows a HELD tree names
 *   have closed (#3850). `maxRemovals` ends the walk once that many trees are removed (or, in a dry run, would
 *   be) and counts the trees it did not reach in `unexamined`; it defaults to no limit, because the limit is
 *   a property of a RUN and `main()` is the run. `pauseMs` is the wait between removals, also `main()`'s. `removeByRef`
 *   (#4620) lets a DIRTY tree go once its work is a ref read back (see the file header); it is the run's policy for the same
 *   reason, and a caller that does not name it keeps today's reading of every dirty tree. `holdOpenPr` (#1167) holds a
 *   removable tree while an open PR names it; `openPulls` reads the open PRs, once per run, and only when that is on. `ticketHold` (HEY-84)
 *   holds a ticket-mode tree whose ticket the board still has; a caller that does not name it holds none.
 */
export function pruneWorktrees(repoRoot: string, deps: PruneDeps = {}): PruneReport {
  const { run = defaultRun, maxRemovals = Infinity } = deps;
  const porcelain = run("git", ["worktree", "list", "--porcelain"], { cwd: repoRoot });
  const entries = parseWorktreeList(porcelain);
  const primaryPath = entries.find((entry) => isPrimaryWorktree(entry.path))?.path ?? null;
  const report: PruneReport = { removed: [], records: [], held: [], dirty: [], cherryPicked: [], inconclusive: [], active: [], skippedPrimary: null, unexamined: 0 };
  const ctx = pruneContextOf(repoRoot, deps, { primaryPath, report });
  for (const entry of entries) { if (isPrimaryWorktree(entry.path)) report.skippedPrimary = entry.path; else if (report.removed.length >= maxRemovals) report.unexamined += 1; else pruneEntry(entry, ctx); }
  return report;
}

/** The run's seams: the git runner, the removal, the clock and the policies that decide what a dirty tree, an open PR or a ticket may hold. */
type PruneDeps = {
  run?: typeof defaultRun; remove?: (path: string, deps: { run: typeof defaultRun; }) => void;
  now?: number; dryRun?: boolean; hash?: (file: string) => string; claim?: typeof claimRefusal;
  record?: typeof recordRemoval; rowsClosed?: typeof rowsClosed; maxRemovals?: number; pauseMs?: number;
  pause?: (ms: number) => void; removeByRef?: boolean; holdOpenPr?: boolean; openPulls?: () => OpenPulls; ticketHold?: TicketHold;
};

/** The report the run fills and the primary tree's path, both read once for the whole run. */
type PruneStart = { primaryPath: string | null; report: PruneReport; };


/**
 * The run's context: the seams the entries are assessed and removed through, read once for the whole run -- the main line's commits (#2020) and the
 * open PRs (#1167, the listing read only when the flag is on; a flag-off run never asks GitHub anything) are one walk each, not one per worktree.
 * @param repoRoot the repository being pruned
 * @param deps the run's seams
 * @param start the report the run fills and the primary tree's path
 * @returns the context every entry is assessed in
 */
function pruneContextOf(repoRoot: string, deps: PruneDeps, start: PruneStart): PruneContext {
  const { run = defaultRun, remove, now = Date.now(), pauseMs = 0, pause = sleep, removeByRef = false, holdOpenPr = false } = deps;
  return {
    repoRoot, run, now, dryRun: deps.dryRun ?? false, primaryPath: start.primaryPath, report: start.report, hash: deps.hash, claim: deps.claim,
    record: deps.record, rowsClosed: deps.rowsClosed ?? rowsClosed, pause: () => pause(pauseMs), removeByRef,
    mainLine: mainLineCommits(repoRoot, { run }),
    remove: remove ?? ((path, { run: r }) => { r("git", ["worktree", "remove", path], { cwd: repoRoot }); }),
    openPulls: holdOpenPr ? (deps.openPulls ?? (() => listOpenPulls()))() : null,
    ticketHold: deps.ticketHold ?? (() => null),
  };
}


/**
 * One non-primary tree: assess it, then put it in exactly one bucket of `ctx.report`, removing it when nothing refuses.
 *
 * The pause sits before every removal but the run's first, so a run that removes one tree waits for nothing.
 *
 * @param entry the tree to assess and bucket
 * @param ctx the run's context
 */
function pruneEntry(entry: WorktreeEntry, ctx: PruneContext) {
  const reported: ReportedWorktree = { path: entry.path, branch: entry.branch };
  const assessment = assessWorktree(ctx.repoRoot, entry, { run: ctx.run, now: ctx.now, ignoreAuthority: ctx.primaryPath });
  const { recovery, stop } = recoveryOrBucket(assessment, entry, ctx);
  if (stop) return;
  const ignorable = recovery !== null ? recovery.ignorable : assessment.ignorable;
  if (heldByChecks(entry, reported, ctx)) return;
  if (recordsRefuse(entry, reported, ctx)) return;
  removeEntry({ reported, ignorable, recovery }, ctx);
}

/**
 * The removal of a tree no check refused: the pause before every removal but the run's first, the claim and the removal, and the bucket the outcome names.
 *
 * @param request the tree, the paths `cleanliness` says to clear first, and the recovery a dirty tree needs
 * @param ctx the run's context
 */

/**
 * The dirty tree's recovery (#4620) and the bucketing of every verdict that is not removable: a DIRTY tree whose work is (or can be made) a ref goes on
 * through every refusal below as a removable one does, and one that cannot be recovered -- or any verdict but `remove` -- is reported in the bucket the
 * answer names and the tree ends here.
 * @param assessment what `assessWorktree` found in the tree
 * @param entry the tree to assess
 * @param ctx the run's context
 * @returns the recovery when the tree is recoverable, and whether the tree is bucketed and ends here
 */
function recoveryOrBucket(assessment: ReturnType<typeof assessWorktree>, entry: WorktreeEntry, ctx: PruneContext): { recovery: Recovery | null; stop: boolean; } {
  const verdict = classify(assessment);
  const reported: ReportedWorktree = { path: entry.path, branch: entry.branch };
  if (verdict === "dirty" && ctx.removeByRef) return recoveryOfDirty(reported, entry, ctx);
  if (verdict !== "remove") {
    ctx.report[VERDICT_BUCKET[verdict]].push(reported);
    return { recovery: null, stop: true };
  }
  return { recovery: null, stop: false };
}

/**
 * A dirty tree whose work may be (or may yet be made into) a ref (#4620): a recoverable tree goes on through every refusal below as a removable one
 * does, and one that cannot be recovered is reported in the bucket the answer names and the tree ends here.
 * @param reported the tree as the report names it
 * @param entry the tree to recover
 * @param ctx the run's context
 * @returns the recovery when the tree is recoverable, and the stop that ends a tree it is not
 */
function recoveryOfDirty(reported: ReportedWorktree, entry: WorktreeEntry, ctx: PruneContext): { recovery: Recovery | null; stop: boolean; } {
  const found = recoveryFor(ctx.repoRoot, entry, { run: ctx.run, now: ctx.now, ignoreAuthority: ctx.primaryPath });
  if (found.into === "recoverable") return { recovery: found.recovery, stop: false };
  if (found.into === "dirty") ctx.report.dirty.push({ ...reported, reason: found.reason }); else ctx.report[found.into].push(reported);
  return { recovery: null, stop: true };
}

/**
 * The holds that keep a tree whatever git says about the work: an open PR of this tree's branch, or carrying its session (#1167), a ticket-mode tree
 * whose ticket the board still has (HEY-84), and the owner standing in it (#2020 BEFORE #1373, and only because it is the cheaper question and the more
 * actionable answer -- a tree that is both held and holding records reports the owner who is standing in it; either refusal removes nothing, so the
 * order decides which reason is printed and nothing else).
 * @param entry the tree to examine
 * @param reported the tree as the report names it
 * @param ctx the run's context
 * @returns whether a hold refused the tree
 */
function heldByChecks(entry: WorktreeEntry, reported: ReportedWorktree, ctx: PruneContext): boolean {
  return heldByOpenPull(entry, reported, ctx) || heldByTicket(entry, reported, ctx) || heldByOwnerStanding(entry, reported, ctx);
}

function heldByOpenPull(entry: WorktreeEntry, reported: ReportedWorktree, ctx: PruneContext): boolean {
  if (ctx.openPulls === null) return false;
  const pr = openPrHold(entry, ctx.openPulls);
  if (pr === null) return false;
  ctx.report.held.push({ ...reported, reason: pr });
  return true;
}

function heldByTicket(entry: WorktreeEntry, reported: ReportedWorktree, ctx: PruneContext): boolean {
  const ticket = ctx.ticketHold(entry.path);
  if (ticket === null) return false;
  ctx.report.held.push({ ...reported, reason: ticket });
  return true;
}

function heldByOwnerStanding(entry: WorktreeEntry, reported: ReportedWorktree, ctx: PruneContext): boolean {
  const stillHeld = heldUnlessReleased(entry, ctx);
  if (!stillHeld.refused) return false;
  ctx.report.held.push({ ...reported, reason: stillHeld.reason });
  return true;
}

/**
 * The unverified gitignored records of one tree (#1373): merged and clean is a fact about what git tracks, and the gitignored records go with the directory.
 * @param entry the tree to examine
 * @param reported the tree as the report names it
 * @param ctx the run's context
 * @returns whether the records refused the tree
 */
function recordsRefuse(entry: WorktreeEntry, reported: ReportedWorktree, ctx: PruneContext): boolean {
  const held = unverifiedRecords(entry.path, ctx.primaryPath, { hash: ctx.hash });
  if (held.refused) {
    ctx.report.records.push({ ...reported, reason: held.reason });
    return true;
  }
  return false;
}


import { pathToFileURL } from "node:url";
import { realpathSync } from "node:fs";
import { refuseUnknownFlags } from "./lib/cli-flags.ts";
if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) {
  main();
}

function removeEntry({ reported, ignorable, recovery }: { reported: ReportedWorktree; ignorable: string[]; recovery: Recovery | null; }, ctx: PruneContext): void {
  if (!ctx.dryRun && ctx.report.removed.length > 0) ctx.pause();
  const outcome = claimThenRemove(reported, ignorable, { claim: ctx.claim, dryRun: ctx.dryRun, run: ctx.run, remove: ctx.remove, record: ctx.record, recovery, repoRoot: ctx.repoRoot, now: ctx.now });
  if (outcome.into === "held") ctx.report.held.push({ ...reported, reason: outcome.reason });
  else if (outcome.into === "dirty") ctx.report.dirty.push(outcome.reason === undefined ? reported : { ...reported, reason: outcome.reason });
  else ctx.report.removed.push({ ...reported, cleared: ignorable, ...recoveryNote(recovery, ctx.dryRun ? undefined : outcome.salvaged) });
}
