// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: remove fully-merged, clean linked worktrees, and name every other one as dirty
/**
 * Imports are relative, not package specifiers, so this file loads before `pnpm install`, where a package specifier fails.
 */
import { statSync } from "node:fs";
import { isPrimaryWorktree } from "./lib/primary-worktree.ts";
import { isInRepository, type WorktreeEntry } from "./lib/worktree-git.ts";
import { unverifiedRecords } from "./lib/worktree-records.ts";
import { rowsClosed } from "./worktree/worktree-removal.ts";
import { MAX_REMOVALS_PER_RUN, PAUSE_BETWEEN_REMOVALS_MS } from "./prune-worktrees/prune-limits.ts";
import type { OpenPulls, PruneContext, PruneReport, Recovery, ReportedWorktree } from "./prune-worktrees/prune-types.ts";
import { assessWorktree, classify } from "./prune-worktrees/worktree-verdicts.ts";
import { folderIsGone, takeGoneRegistrations } from "./prune-worktrees/gone-registrations.ts";
import { recoveryFor, recoveryNote } from "./prune-worktrees/dirty-recovery.ts";
import { cliWorktreeGit } from "./prune-worktrees/worktree-git-cli.ts";
import type { WorktreeGit } from "./prune-worktrees/worktree-git.ts";
import { heldUnlessReleased } from "./prune-worktrees/owner-holds.ts";
import { listOpenPulls, openPrHold } from "./prune-worktrees/open-pr-holds.ts";
import { claimThenRemove } from "./prune-worktrees/removal-and-log.ts";
import { ticketHoldFrom, openPrHoldOn } from "./prune-worktrees/run-settings.ts";
import { formatStranded, strandedWork } from "./prune-worktrees/stranded-report.ts";
import { formatAppliedReport, formatDryRunReport } from "./prune-worktrees/report-text.ts";
import type { PruneAndReportOptions, PruneDependencies, PruneStart } from "./prune-worktrees.types.ts";

/**
 * A synchronous sleep: the whole tool is synchronous, and the pause is the point of the run's shape.
 *
 * @param ms the pause in milliseconds
 */
const sleep = (ms: number): void => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); };

export { isPrimaryWorktree } from "./lib/primary-worktree.ts";
export { OPEN_PR_HOLD_FLAG } from "./lib/open-pr-hold-flag.ts";
export { cleanliness, detachedMergeStatus, ignoredByAuthority, isWorkingTreeClean, mergeStatus, parseWorktreeList, primaryWorktreeOf, type WorktreeEntry } from "./lib/worktree-git.ts";
export { listRecordFiles, RECORDS_DIR, sha256OfFile, unverifiedRecords } from "./lib/worktree-records.ts";
export { ACTIVITY_WINDOW_MS, CLOSED_ROW_RELEASE_AGE_MS, MAX_REMOVALS_PER_RUN, PAUSE_BETWEEN_REMOVALS_MS, PULL_LIST_LIMIT } from "./prune-worktrees/prune-limits.ts";
export { SALVAGE_REF_PREFIX, salvageTracked } from "./prune-worktrees/salvage-pins.ts";
export { recoveryFor, trackedStatus } from "./prune-worktrees/dirty-recovery.ts";
export { deliveredOwnCommit, heldByOwner } from "./prune-worktrees/owner-holds.ts";
export { listOpenPulls } from "./prune-worktrees/open-pr-holds.ts";
export { recentGitActivity } from "./prune-worktrees/git-activity.ts";
export { classify, cleanlinessIn, isContentMerged } from "./prune-worktrees/worktree-verdicts.ts";
export { openPrHoldOn, ticketHoldFrom } from "./prune-worktrees/run-settings.ts";
export { cliWorktreeGit } from "./prune-worktrees/worktree-git-cli.ts";
export type { WorktreeGit } from "./prune-worktrees/worktree-git.ts";
export { formatStranded, strandedWork, trackedChanges } from "./prune-worktrees/stranded-report.ts";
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
  const isDryRun = !process.argv.includes("--apply");
  const root = rootOf(process.argv);
  if (isInRepository(root)) return pruneAndReport(root, { dryRun: isDryRun });
  process.stdout.write(`${root} is not a git repository: it has no worktrees to prune\n`);
}

/**
 * Prunes the worktrees of the repository at `root`, or lists what would go in a `dryRun`, and prints both reports: the policy of one run of the command.
 *
 * @param root the repository
 * @param run whether this is a listing, what to ask git with, and where the text goes
 * @param run.dryRun whether nothing is removed
 * @param run.git git, on the repository at `root`
 * @param run.write takes each piece of the output
 * @param run.pause waits between two removals, for real unless a test counts the waits
 */
export async function pruneAndReport(root: string, { dryRun, git = cliWorktreeGit(root), write = (text) => { process.stdout.write(text); }, pause = sleep }: Readonly<PruneAndReportOptions>): Promise<void> {
  const tickets = await ticketHoldFrom();
  const report = pruneWorktrees(root, { git, dryRun, maxRemovals: MAX_REMOVALS_PER_RUN, pauseMs: PAUSE_BETWEEN_REMOVALS_MS, pause, removeByRef: true, holdOpenPr: await openPrHoldOn(), ticketHold: tickets.hold });
  write((dryRun ? formatDryRunReport(report) : formatAppliedReport(report)) + "\n");
  if (tickets.notice !== null) write(`${tickets.notice}\n`);
  write(`\n${formatStranded(strandedWork(root, { git }))}\n`);
}

/** The directory the prune walks from: the positional argument in `argv` when it names a directory, and where the process is otherwise. */
function rootOf(argv: string[]): string {
  const repositoryRoot = argv.slice(2).find((a) => !a.startsWith("--")) ?? process.cwd();
  return statSync(repositoryRoot).isDirectory() ? repositoryRoot : process.cwd();
}


/**
 * The whole flow: list, classify, remove the clean+merged, name the rest, never touch the primary.
 * A tree whose folder is gone is not judged: its registration is taken away first (`takeGoneRegistrations`).
 * The primary checkout is never removed: it drives the fleet, and `isPrimaryWorktree` recognises it by structure, not by path.
 *
 * @param repositoryRoot the repository whose `git worktree list` is authoritative
 * @param [dependencies] `git` is what git says and does (`cliWorktreeGit` of `repositoryRoot` when not given). `dryRun` skips the removal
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
export function pruneWorktrees(repositoryRoot: string, dependencies: PruneDependencies = {}): PruneReport {
  const { git = cliWorktreeGit(repositoryRoot), maxRemovals = Infinity } = dependencies;
  const report: PruneReport = { removed: [], records: [], held: [], dirty: [], cherryPicked: [], inconclusive: [], active: [], gone: [], goneKept: [], skippedPrimary: null, unexamined: 0 };
  takeGoneRegistrations({ git, now: dependencies.now ?? Date.now(), dryRun: dependencies.dryRun ?? false, report });
  const entries = git.worktrees().filter((entry) => isPrimaryWorktree(entry.path) || !folderIsGone(entry.path));
  const primaryPath = entries.find((entry) => isPrimaryWorktree(entry.path))?.path ?? null;
  const context = pruneContextOf(git, dependencies, { primaryPath, report });
  for (const entry of entries) { if (isPrimaryWorktree(entry.path)) report.skippedPrimary = entry.path; else if (report.removed.length >= maxRemovals) report.unexamined += 1; else pruneEntry(entry, context); }
  return report;
}



/**
 * The run's context: the seams the entries are assessed and removed through, read once for the whole run -- the main line's commits (#2020) and the
 * open PRs (#1167, the listing read only when the flag is on; a flag-off run never asks GitHub anything) are one walk each, not one per worktree.
 * @param git git, on the repository being pruned
 * @param dependencies the run's seams
 * @param start the report the run fills and the primary tree's path
 * @returns the context every entry is assessed in
 */
function pruneContextOf(git: WorktreeGit, dependencies: PruneDependencies, start: PruneStart): PruneContext {
  const { remove, now = Date.now(), pauseMs = 0, pause = sleep, removeByRef = false, holdOpenPr = false } = dependencies;
  return {
    git, now, dryRun: dependencies.dryRun ?? false, primaryPath: start.primaryPath, report: start.report, hash: dependencies.hash, claim: dependencies.claim,
    record: dependencies.record, rowsClosed: dependencies.rowsClosed ?? rowsClosed, pause: () => pause(pauseMs), removeByRef,
    mainLine: git.mainLine(),
    remove: remove ?? ((path, { git: asked }) => { asked.removeTree(path); }),
    openPulls: holdOpenPr ? (dependencies.openPulls ?? (() => listOpenPulls()))() : null,
    ticketHold: dependencies.ticketHold ?? (() => null),
  };
}


/**
 * One non-primary tree: assess it, then put it in exactly one bucket of `context.report`, removing it when nothing refuses.
 *
 * The pause sits before every removal but the run's first, so a run that removes one tree waits for nothing.
 *
 * @param entry the tree to assess and bucket
 * @param context the run's context
 */
function pruneEntry(entry: WorktreeEntry, context: PruneContext) {
  const reported: ReportedWorktree = { path: entry.path, branch: entry.branch };
  const assessment = assessWorktree(entry, { git: context.git, now: context.now, ignoreAuthority: context.primaryPath });
  const { recovery, stop } = recoveryOrBucket(assessment, entry, context);
  if (stop) return;
  if (isHeldByChecks(entry, reported, context) || isRefusedByRecords(entry, reported, context)) return;
  const ignorable = recovery === null ? assessment.ignorable : recovery.ignorable;
  removeEntry({ reported, ignorable, recovery }, context);
}

/**
 * The removal of a tree no check refused: the pause before every removal but the run's first, the claim and the removal, and the bucket the outcome names.
 *
 * @param request the tree, the paths `cleanliness` says to clear first, and the recovery a dirty tree needs
 * @param context the run's context
 */

/**
 * The dirty tree's recovery (#4620) and the bucketing of every verdict that is not removable: a DIRTY tree whose work is (or can be made) a ref goes on
 * through every refusal below as a removable one does, and one that cannot be recovered -- or any verdict but `remove` -- is reported in the bucket the
 * answer names and the tree ends here.
 * @param assessment what `assessWorktree` found in the tree
 * @param entry the tree to assess
 * @param context the run's context
 * @returns the recovery when the tree is recoverable, and whether the tree is bucketed and ends here
 */
function recoveryOrBucket(assessment: ReturnType<typeof assessWorktree>, entry: WorktreeEntry, context: PruneContext): { recovery: Recovery | null; stop: boolean; } {
  const verdict = classify(assessment);
  const reported: ReportedWorktree = { path: entry.path, branch: entry.branch };
  if (verdict === "dirty" && context.removeByRef) return recoveryOfDirty(reported, entry, context);
  if (verdict !== "remove") {
    context.report[VERDICT_BUCKET[verdict]].push(reported);
    return { recovery: null, stop: true };
  }
  return { recovery: null, stop: false };
}

/**
 * A dirty tree whose work may be (or may yet be made into) a ref (#4620): a recoverable tree goes on through every refusal below as a removable one
 * does, and one that cannot be recovered is reported in the bucket the answer names and the tree ends here.
 * @param reported the tree as the report names it
 * @param entry the tree to recover
 * @param context the run's context
 * @returns the recovery when the tree is recoverable, and the stop that ends a tree it is not
 */
function recoveryOfDirty(reported: ReportedWorktree, entry: WorktreeEntry, context: PruneContext): { recovery: Recovery | null; stop: boolean; } {
  const found = recoveryFor(entry, { git: context.git, now: context.now, ignoreAuthority: context.primaryPath });
  if (found.into === "recoverable") return { recovery: found.recovery, stop: false };
  if (found.into === "dirty") context.report.dirty.push({ ...reported, reason: found.reason }); else context.report[found.into].push(reported);
  return { recovery: null, stop: true };
}

/**
 * The holds that keep a tree whatever git says about the work: an open PR of this tree's branch, or carrying its session (#1167), a ticket-mode tree
 * whose ticket the board still has (HEY-84), and the owner standing in it (#2020 BEFORE #1373, and only because it is the cheaper question and the more
 * actionable answer -- a tree that is both held and holding records reports the owner who is standing in it; either refusal removes nothing, so the
 * order decides which reason is printed and nothing else).
 * @param entry the tree to examine
 * @param reported the tree as the report names it
 * @param context the run's context
 * @returns whether a hold refused the tree
 */
function isHeldByChecks(entry: WorktreeEntry, reported: ReportedWorktree, context: PruneContext): boolean {
  return isHeldByOpenPull(entry, reported, context) || isHeldByTicket(entry, reported, context) || isHeldByOwnerStanding(entry, reported, context);
}

function isHeldByOpenPull(entry: WorktreeEntry, reported: ReportedWorktree, context: PruneContext): boolean {
  if (context.openPulls === null) return false;
  const pr = openPrHold(entry, context.openPulls);
  if (pr === null) return false;
  context.report.held.push({ ...reported, reason: pr });
  return true;
}

function isHeldByTicket(entry: WorktreeEntry, reported: ReportedWorktree, context: PruneContext): boolean {
  const ticket = context.ticketHold(entry.path);
  if (ticket === null) return false;
  context.report.held.push({ ...reported, reason: ticket });
  return true;
}

function isHeldByOwnerStanding(entry: WorktreeEntry, reported: ReportedWorktree, context: PruneContext): boolean {
  const stillHeld = heldUnlessReleased(entry, context);
  if (!stillHeld.refused) return false;
  context.report.held.push({ ...reported, reason: stillHeld.reason });
  return true;
}

/**
 * The unverified gitignored records of one tree (#1373): merged and clean is a fact about what git tracks, and the gitignored records go with the directory.
 * @param entry the tree to examine
 * @param reported the tree as the report names it
 * @param context the run's context
 * @returns whether the records refused the tree
 */
function isRefusedByRecords(entry: WorktreeEntry, reported: ReportedWorktree, context: PruneContext): boolean {
  const held = unverifiedRecords(entry.path, context.primaryPath, { hash: context.hash });
  if (held.refused) {
    context.report.records.push({ ...reported, reason: held.reason });
    return true;
  }
  return false;
}


import { pathToFileURL } from "node:url";
import { realpathSync } from "node:fs";
import { refuseUnknownFlags } from "./lib/cli-flags.ts";
if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) {
  await main();
}

function removeEntry({ reported, ignorable, recovery }: { reported: ReportedWorktree; ignorable: string[]; recovery: Recovery | null; }, context: PruneContext): void {
  if (!context.dryRun && context.report.removed.length > 0) context.pause();
  const outcome = claimThenRemove(reported, ignorable, { claim: context.claim, dryRun: context.dryRun, git: context.git, remove: context.remove, record: context.record, recovery, now: context.now });
  if (outcome.into === "held") context.report.held.push({ ...reported, reason: outcome.reason });
  else if (outcome.into === "dirty") context.report.dirty.push(outcome.reason === undefined ? reported : { ...reported, reason: outcome.reason });
  else context.report.removed.push({ ...reported, cleared: ignorable, ...recoveryNote(recovery, context.dryRun ? undefined : outcome.salvaged) });
}
