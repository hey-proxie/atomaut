                                            // a truly abandoned tree well within an hour of prune runs
import { existsSync, readFileSync } from "node:fs";
import { isPrimaryWorktree } from "./lib/primary-worktree.ts";
import { OPEN_PR_HOLD_FLAG } from "./lib/open-pr-hold-flag.ts";
import { cleanliness, detachedMergeStatus, ignoredByAuthority, isWorkingTreeClean, mergeStatus, parseWorktreeList, primaryWorktreeOf, type WorktreeEntry } from "./lib/worktree-git.ts";
import { listRecordFiles, RECORDS_DIR, sha256OfFile, unverifiedRecords } from "./lib/worktree-records.ts";
// RELATIVE for the same reason as `cli-flags.ts` below (#1373): a package specifier dies before
// `pnpm install`.
import { worktreeOwner } from "./worktree-owner.ts";
import { claimRefusal, recordRemoval, rowsClosed } from "./worktree-removal.ts";
import { SESSION_PREFIX } from "./project-vocabulary.ts";
import { stateEntryPath } from "./host-config.ts";
import { type TicketHold } from "./ticket-mode/worktree-hold.ts";

export { isPrimaryWorktree, OPEN_PR_HOLD_FLAG };
export { cleanliness, detachedMergeStatus, ignoredByAuthority, isWorkingTreeClean, mergeStatus, parseWorktreeList, primaryWorktreeOf, type WorktreeEntry };
export { listRecordFiles, RECORDS_DIR, sha256OfFile, unverifiedRecords };

/**
/**
 * #671/#696: THIS FUNCTION USED TO EXIST AND IT ASKED THE WRONG QUESTION.
 *
 * ```js
 * export function isStandingBranch(branch) { return !branch.startsWith("agent/"); }
 * ```
 *
 * It exempted 42 of 103 worktrees on the live host because their branch was `pm/`, `lead/`, `ceo/` or
 * `dispatcher/` rather than `agent/` -- a ROLE tree, "never a prune candidate at all, regardless of merge
 * or clean state." The trouble is that **merged-and-clean is not a property of a name.** A `pm/` worktree
 * whose branch landed a week ago and whose tree is spotless is exactly as removable as an `agent/` one,
 * and the evidence is that their owner removed nine of them by hand the same morning -- every one merged
 * and clean -- because the tool would not.
 *
 * `classify` below now asks only about STATE: merged into `origin/main`, clean, not recently active, not
 * the primary. There is no name clause and no prefix clause left in this file, and the STANDING bucket
 * is gone with them.
 *
 * WHAT REPLACES IT IS NOT NOTHING. A role tree is usually somebody's CURRENT WORKING DIRECTORY, which is
 * the real hazard, and a prefix never measured that either -- it protected a finished `lead/` tree and
 * left a live `agent/` one exposed. The three things that actually protect a tree somebody is standing
 * in are the ACTIVE window (#220: git activity inside the last N minutes), the announce-one-cycle rule,
 * and `--apply` being explicit (#669). All three key on what is happening rather than on what it is
 * called.
 */

/**
 * #2020: A TREE A SESSION STILL HOLDS, WHICH MERGED+CLEAN+INACTIVE CANNOT SEE.
 *
 * A claim (`row-claim.ts`) makes a worktree and stamps it (`.a11y-owner`, #1128) BEFORE any work
 * happens in it. Until that session's first commit, the tree's HEAD is still a commit on `origin/main`,
 * so `merge-base --is-ancestor` answers MERGED, `git status` answers CLEAN once the ignored entries are
 * discounted, and the only thing left is the activity window -- which times a COMMAND, while a claim is
 * measured in hours. That is not a hypothetical: the two trees the 2026-09-22 dry run named ACTIVE were
 * the role trees of two running sessions, and the ten minutes was luck.
 *
 * THE FACT THAT SEPARATES A HELD TREE FROM A FINISHED ONE IS WHETHER IT HAS DELIVERED ANYTHING, and both
 * halves are on disk, so THIS CHECK spends no API budget (#1950 ruled the prune unit gh-free on that ground; #2782 later added
 * ONE `gh issue view` per otherwise-removable tree in `claimThenRemove`, after the wt-2623 incident showed that this check reads
 * only the COPY of a claim -- see that function and `worktree-prune.service.in`):
 *   - it is STAMPED -- some session said this tree is theirs;
 *   - and its HEAD is a commit on `origin/main`'s OWN FIRST-PARENT LINE, so the branch has produced no
 *     commit of its own. A branch whose work landed is reached by main only THROUGH the merge that
 *     brought it, which makes its tip a second parent and never a point on that line.
 *
 * `commitsNotOnMain` cannot tell these apart and that is why it is not used here: a branch that never
 * committed and a branch whose commits merged both read 0 ahead. First-parent membership is the question
 * that separates "main already contained this commit" from "main had to merge this commit".
 *
 * WHAT THIS DOES NOT PROTECT, said plainly rather than left to be discovered:
 *   - an UNSTAMPED tree, which is every tree made before #1128 and any made without the stamp. Measured
 *     here 2026-09-22: 6 of the 97 merged linked worktrees, one of them a live session's role tree.
 *     `worktree-owner.ts` refuses to invent a stamp for a tree whose owner nobody recorded, and
 *     inventing one here would name whoever ran the prune; the remedy is `pnpm run worktree:stamp`.
 *   - a stamped tree whose owner finished and never released it, which is now refused for ever. That is
 *     the cost, and it is bounded by measurement rather than by hope: on this host 8 of 129 linked trees
 *     are held, 83 of the 91 stamped-and-merged ones still remove. This is not "stop pruning" wearing a
 *     better name, which is the failure the row's own Done-when guards against.
 *   - a repository that merges by FAST-FORWARD or rebase, where a delivered branch's own commits DO land
 *     on the first-parent line, so a finished tree would read as held. The error is a leaked directory
 *     rather than a deleted one, which is the direction this file chooses everywhere else. Every PR here
 *     merges as a merge commit.
 *
 * WIDENING `ACTIVITY_WINDOW_MS` INSTEAD WAS REFUSED, and by the row rather than by preference: a window
 * wide enough for an overnight idle is wide enough to stop the prune doing anything, against a measured
 * leak of about 15 trees a day (#2000). This adds a fact; it does not blunt the clock.
 *
 * #2149: A STANDING TREE IS HELD ON WHAT IT IS, NOT ON WHERE ITS HEAD SITS. Everything above holds a tree
 * only until its own work merges, which is right for a tree made for ONE row and wrong for a tree a session
 * keeps across many: the minute its own commit landed it read `delivered` and sat ten quiet minutes from
 * `--apply`. Work landing is not the session finishing with the tree, and for a standing tree they are
 * weeks apart. THE GROUND, STATED: a tree with NO BRANCH OF ITS OWN -- a detached HEAD -- is a standing
 * checkout. `row-claim` makes every row tree with `-b agent/<slug>-<row>`, so a row tree always has a
 * branch whose delivery can mean "this row is done"; the role and policy trees (`role-*`, `wt-*-policy`,
 * `wt-*-rows`, measured 2026-09-24: all ten stamped, all detached) are moved between rows with
 * `git checkout --detach`, so they have no branch and nothing whose merge could finish them. Detachment is
 * read from git and does not move when a commit merges, which is the property the position test lacked.
 *
 * WHAT THIS COSTS, and what it does not: a row tree its owner detached after delivering is now refused
 * whatever its position (on main's line it already was) -- a leaked directory, the direction this file
 * chooses everywhere. A row tree that stays on its branch still removes once delivered, and that is
 * deliberate rather than a gap: it is disposable, and this row asks for a better question, not a longer
 * timer. An UNSTAMPED standing tree is still unprotected, for the reason given above.
 */

export type PruneReport = { removed: ReportedWorktree[], records: (ReportedWorktree & { reason: string })[], held: (ReportedWorktree & { reason: string })[], dirty: ReportedWorktree[], cherryPicked: ReportedWorktree[], inconclusive: ReportedWorktree[], active: ReportedWorktree[], skippedPrimary: string | null, unexamined: number, };

export type RecoveryVerdict = { into: "recoverable", recovery: Recovery } | { into: "dirty", reason: string } | { into: "active" } | { into: "inconclusive" };

/** The canary state file's name: `CANARY_STATE_FILE` in org-health.ts. The open-PR test writes that name and reads it back through `openPrHoldOn`. */
const CANARY_FILE = "machinery-canary.json";

export type PruneContext = { repoRoot: string, run: typeof defaultRun, now: number, dryRun: boolean, primaryPath: string | null, mainLine: Set<string> | null, report: PruneReport, hash?: (file: string) => string, rowsClosed: typeof rowsClosed, pause: () => void, remove: (path: string, deps: { run: typeof defaultRun }) => void, claim?: typeof claimRefusal, record?: typeof recordRemoval, removeByRef: boolean, openPulls: OpenPulls | null, ticketHold: TicketHold, };

async function main() {
  // Guarded per #164: positional repo root; git flags go onward.
  refuseUnknownFlags(["--apply"],
    { entry: import.meta.url, command: "node packages/agent-org/src/prune-worktrees.ts" });
  // THE DEFAULT IS THE LISTING, AND IT IS THE WRONG WAY ROUND UNTIL IT IS NOT. Measured 2026-09-09: a
  // session ran `pnpm run worktrees:prune` to READ its breakdown before writing a row about worktree
  // accounting, and it removed three worktrees belonging to three other sessions. No work was lost -- the
  // tool refuses anything dirty or unmerged -- but a command whose name reads as a report, on a host with
  // nine live sessions, is one somebody runs to look.
  //
  // `lab:reset` already has this shape (`-e apply=true`) and for the same reason: it exists because the
  // manual alternative once destroyed release-eligible weights.
  const dryRun = !process.argv.includes("--apply");
  const root = rootOf(process.argv);
  const tickets = await ticketHoldFrom();
  const report = pruneWorktrees(root, { dryRun, maxRemovals: MAX_REMOVALS_PER_RUN, pauseMs: PAUSE_BETWEEN_REMOVALS_MS, removeByRef: true, holdOpenPr: await openPrHoldOn(), ticketHold: tickets.hold });
  process.stdout.write((dryRun ? formatDryRunReport(report) : formatAppliedReport(report)) + "\n");
  if (tickets.notice !== null) process.stdout.write(`${tickets.notice}\n`);
  // #933: PRINTED ON EVERY RUN, INCLUDING `--apply`, and after the removals rather than instead of them.
  // The prune already refuses a dirty worktree; the gap this closes is that nobody hears the refusal, so
  // the report has to be in the output somebody already reads rather than behind a flag they would have to
  // know about.
  process.stdout.write(`\n${formatStranded(strandedWork(root))}\n`);
}

/**
 * What `main()` prints on a dry run. WOULD REMOVE versus REMOVED, never the same word. A listing that says "removed" is indistinguishable
 * from a run that removed, and the whole purpose of the dry run is that a session can read the list one cycle before its directory disappears.
 */
export function formatDryRunReport(report: PruneReport) {
  return reportText(report, `WOULD REMOVE ${report.removed.length} worktree(s) -- nothing has been removed; pass --apply to `
    + "remove them, and announce the list one cycle first so no session loses its working directory:");
}

/** The report's lines after the header that says what the run did. */
function reportText(report: PruneReport, header: string) {
  const lines = [header];
  // NAMING WHAT WAS DELETED THAT GIT WAS NOT TRACKING (#2012). These paths are removed by the prune
  // itself rather than by `git worktree remove`, and a delete nobody can see in the log is the shape this
  // whole file is about.
  for (const removal of report.removed) {
    const cleared = removal.cleared !== undefined && removal.cleared.length > 0
      ? `  [cleared, ignored by the primary checkout: ${removal.cleared.join(", ")}]` : "";
    const recovered = removal.recovery !== undefined ? `  [${removal.recovery}]` : "";
    lines.push(`  ${removal.path}  (${removal.branch ?? "detached"})${cleared}${recovered}`);
  }
  if (report.held.length > 0) {
    lines.push(`refused ${report.held.length} HELD worktree(s) -- each line says what holds it; nothing removed:`);
    for (const r of report.held) lines.push(`  ${r.path}  (${r.branch ?? "detached"}): ${r.reason}`);
  }
  if (report.records.length > 0) {
    lines.push(`refused ${report.records.length} worktree(s) holding ${RECORDS_DIR}/ records not verified in the `
      + "primary checkout (#1373) -- nothing removed:");
    for (const r of report.records) lines.push(`  ${r.path}  (${r.branch ?? "detached"}): ${r.reason}`);
  }
  if (report.unexamined > 0) {
    lines.push(`stopped at the per-run removal limit (#3850): ${report.unexamined} worktree(s) not `
      + "examined this run, left for the next one -- a backlog drains over several runs, never in one burst");
  }
  pushSection(lines, report.dirty,
    `refused ${report.dirty.length} DIRTY worktree(s) -- uncommitted or unmerged work, named, nothing removed:`);
  pushSection(lines, report.active,
    `${report.active.length} ACTIVE worktree(s) -- merged and clean, but git activity inside the last `
    + `${Math.round(ACTIVITY_WINDOW_MS / 60000)} minute(s); a session may be mid-command, nothing removed:`);
  pushSection(lines, report.inconclusive,
    `${report.inconclusive.length} INCONCLUSIVE worktree(s) -- merge, clean or activity status could not `
    + `be determined; never guessed at, nothing removed:`);
  pushSection(lines, report.cherryPicked,
    `${report.cherryPicked.length} CHERRY-PICKED worktree(s) -- content already on main under different `
    + `commits, not a literal ancestor; a human decides, nothing removed:`);
  if (report.skippedPrimary) lines.push(`primary checkout, never touched: ${report.skippedPrimary}`);
  return lines.join("\n");
}

/**
 * What `main()` prints. EXPORTED for #1373's test: a fixture cannot be made to look inactive through argv,
 * because the CLI's own `git status` rewrites the index `recentGitActivity` dates it by.
 */
export function formatAppliedReport(report: PruneReport) {
  return reportText(report, `removed ${report.removed.length} worktree(s):`);
}

/**
 * The whole flow: list, classify, remove the clean+merged, name the rest, never touch the primary.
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
 * @returns
 */
export function pruneWorktrees(repoRoot: string, deps: PruneDeps = {}): PruneReport {
  const { run = defaultRun, maxRemovals = Infinity } = deps;
  const porcelain = run("git", ["worktree", "list", "--porcelain"], { cwd: repoRoot }); const entries = parseWorktreeList(porcelain);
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
 */
function pruneEntry(entry: WorktreeEntry, ctx: PruneContext) {
  const { report, run } = ctx;
  const reported: ReportedWorktree = { path: entry.path, branch: entry.branch };
  const assessment = assessWorktree(ctx.repoRoot, entry, { run, now: ctx.now, ignoreAuthority: ctx.primaryPath });
  const { recovery, stop } = recoveryOrBucket(assessment, entry, ctx);
  if (stop) return;
  const ignorable = recovery !== null ? recovery.ignorable : assessment.ignorable;
  if (heldByChecks(entry, reported, ctx)) return;
  if (recordsRefuse(entry, reported, ctx)) return;
  // #3850: the pause sits BEFORE every removal but the run's first, so a run that removes one tree waits for nothing.
  if (!ctx.dryRun && report.removed.length > 0) ctx.pause();
  const outcome = claimThenRemove(reported, ignorable,
    { claim: ctx.claim, dryRun: ctx.dryRun, run, remove: ctx.remove, record: ctx.record, recovery, repoRoot: ctx.repoRoot, now: ctx.now });
  if (outcome.into === "held") report.held.push({ ...reported, reason: outcome.reason });
  else if (outcome.into === "dirty") report.dirty.push(outcome.reason === undefined ? reported : { ...reported, reason: outcome.reason });
  else report.removed.push({ ...reported, cleared: ignorable, ...recoveryNote(recovery, ctx.dryRun ? undefined : outcome.salvaged) });
}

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
  if (verdict !== "remove") { ctx.report[VERDICT_BUCKET[verdict]].push(reported); return { recovery: null, stop: true }; }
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
  const report = ctx.report;
  if (ctx.openPulls !== null) { const pr = openPrHold(entry, ctx.openPulls); if (pr !== null) { report.held.push({ ...reported, reason: pr }); return true; } }
  const ticket = ctx.ticketHold(entry.path);
  if (ticket !== null) { report.held.push({ ...reported, reason: ticket }); return true; }
  const stillHeld = heldUnlessReleased(entry, ctx);
  if (stillHeld.refused) { report.held.push({ ...reported, reason: stillHeld.reason }); return true; }
  return false;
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
  if (held.refused) { ctx.report.records.push({ ...reported, reason: held.reason }); return true; }
  return false;
}

/**
 * #1167: why an OPEN PR holds this tree, or null when none does. A PR holds it when the PR's head branch is the tree's branch,
 * or when the PR carries the tree's session label (the name in its `.a11y-owner` stamp). A listing that could not be read holds
 * EVERY tree: the prune cannot say that no PR is open, so it removes nothing.
 * @param entry @param {OpenPulls} listing
 * @returns
 */
function openPrHold(entry: WorktreeEntry, listing: OpenPulls): string | null {
  if (!listing.read) return `${entry.path} is kept: the open pull requests could not be listed (${listing.reason}), so no PR can be ruled out`;
  const owner = worktreeOwner(entry.path);
  const label = owner === null ? null : `${SESSION_PREFIX}${owner}`;
  for (const pull of listing.pulls) {
    const onBranch = entry.branch !== null && pull.headRefName === entry.branch;
    const onLabel = label !== null && pull.labels.includes(label);
    if (onBranch) return `${entry.path} is kept: open pull request #${pull.number} (${pull.url}) has head branch ${entry.branch}`;
    if (onLabel) return `${entry.path} is kept: open pull request #${pull.number} (${pull.url}) carries ${label}`;
  }
  return null;
}

/**
 * #3850: THE OWNER'S HOLD, UNLESS THE ROW HAS RELEASED IT. `heldByOwner` refuses a stamped tree whose branch has delivered nothing or
 * which is detached; this lifts that refusal only when BOTH the tree has been quiet for `CLOSED_ROW_RELEASE_AGE_MS` and every row it
 * names is CLOSED. The quiet is asked first because it is local and the row costs an API call; an unanswered quiet question keeps the
 * hold, as does an unreadable row. Dirty and unmerged trees never get here -- `classify` has already refused them.
 *
 * @returns
 */
function heldUnlessReleased(entry: WorktreeEntry, ctx: PruneContext): { refused: false; } | { refused: true; reason: string; } {
  const held = heldByOwner(entry.path, ctx.mainLine, { run: ctx.run });
  if (!held.refused) return held;
  const quiet = recentGitActivity(entry.path, { run: ctx.run, now: ctx.now, windowMs: CLOSED_ROW_RELEASE_AGE_MS });
  if (quiet !== false) return held;
  const row = ctx.rowsClosed(entry);
  return row.closed ? { refused: false } : { refused: true, reason: `${held.reason}. ${row.reason}` };
}

/**
 * #4620: DOES A DIRTY TREE'S WORK LIVE IN A REF, AND IS THE TREE OTHERWISE FREE TO GO? Called only for a `classify` verdict of
 * `"dirty"` (a cherry-picked tree is a human's, and an inconclusive one is not guessed at). It asks, in this order, and a tree
 * that fails one is reported in the bucket the question names and never salvaged:
 *   1. ACTIVE: git activity inside the window -- asked HERE because `assessWorktree` only asks it of a merged, clean tree, and
 *      a tree with a tracked edit is the one a session is most likely standing in. A tree it cannot ask about is INCONCLUSIVE.
 *   2. untracked work (see `trackedStatus`): DIRTY, nothing written.
 *   3. HEAD read back: a named branch must resolve, as `refs/heads/<branch>`, to the SAME sha as HEAD -- the ref a surviving
 *      branch is. A branch whose ref is missing or elsewhere is DIRTY; so is a DETACHED tree with no tracked edit, whose commits
 *      no ref names (that population is not this row's: only edits are pinned there).
 * A detached tree WITH tracked edits is recoverable: `salvageTracked` pins its HEAD and the edits.
 *
 * @returns
 */
export function recoveryFor(repoRoot: string, entry: WorktreeEntry, { run, now, ignoreAuthority }: { run: typeof defaultRun; now: number; ignoreAuthority: string | null; }): RecoveryVerdict {
  const active = recentGitActivity(entry.path, { run, now });
  if (active === "unknown") return { into: "inconclusive" };
  if (active) return { into: "active" };
  const status = trackedStatus(entry.path, { run, ignoreAuthority });
  if (status === "unknown") return { into: "inconclusive" };
  if (status.untrackedWork) {
    return { into: "dirty", reason: "it holds untracked files the primary checkout does not ignore, which no ref carries and `git worktree remove` refuses" };
  }
  let head = "";
  try {
    head = readCommit(entry.path, "HEAD", run);
  } catch {
    // left empty: the refusal below is the same for a HEAD that does not resolve and one that prints nothing
  }
  if (head === "") return { into: "dirty", reason: "its HEAD does not resolve to a commit, so there is nothing to read back" };
  if (entry.branch === null) {
    if (status.tracked === 0) {
      return { into: "dirty", reason: `its HEAD is detached at ${head.slice(0, 12)} and no ref holds it, and it has no tracked edit to pin` };
    }
    return { into: "recoverable", recovery: { head, branch: null, salvage: true, ignorable: status.ignorable, intentToAdd: status.intentToAdd } };
  }
  let named = "";
  try {
    named = readCommit(repoRoot, `refs/heads/${entry.branch}`, run);
  } catch {
    // an unresolved name is the same answer as one that resolves elsewhere: no ref reads back as HEAD
  }
  if (named === "" || named !== head) {
    return { into: "dirty", reason: `refs/heads/${entry.branch} ${named === "" ? "does not resolve" : `reads ${named.slice(0, 12)}`}, not HEAD ${head.slice(0, 12)}, so no surviving ref holds its commits` };
  }
  return { into: "recoverable", recovery: { head, branch: entry.branch, salvage: status.tracked > 0, ignorable: status.ignorable, intentToAdd: status.intentToAdd } };
}

/**
 * #1167: whether `prune.holdOpenPr` is ON in the canary state. Read in `main()` and nowhere else. An absent state file is the
 * empty state (flag OFF); an unreadable one is OFF too, with a line saying so. `dir` is for tests.
 * @param [dir]
 * @returns
 */
export async function openPrHoldOn(dir?: string): Promise<boolean> {
  // Inside the try: a host with no declaration cannot name the state dir, and that must read the flag OFF, not stop the prune.
  try {
    const path = `${dir ?? stateEntryPath("")}/${CANARY_FILE}`;
    return flagOnIn(existsSync(path) ? readFileSync(path, "utf8") : null, OPEN_PR_HOLD_FLAG);
  } catch (error) {
    process.stderr.write(`${OPEN_PR_HOLD_FLAG}: ${CANARY_FILE} is unreadable (${String((error as Error).message).split("\n")[0]}); the flag reads OFF.\n`);
    return false;
  }
}

/**
 * `machineryFlagOn(parseCanaryState(text), name)` from org-health.ts, written out here: org-health is a hub whose import graph reaches `gh`,
 * and the prune must not reach it for one flag (`host-units.ts`'s `ghSpawnReachedFrom` walks the closure). The test holds the two equal over
 * the same texts. Absent or empty is OFF; a text that is not `{ flags, samples, memo }` throws; a flag is ON only when its record says `on: true`.
 */
function flagOnIn(text: string | null, name: string): boolean {
  if (text === null || text.trim() === "") return false;
  const raw = JSON.parse(text) as { flags?: Record<string, { on?: boolean; } | undefined>; samples?: unknown; };
  const isMalformedState = typeof raw !== "object" || raw === null || typeof raw.flags !== "object" || !Array.isArray(raw.samples);
  if (isMalformedState) throw new Error(`${CANARY_FILE} is not { flags, samples, memo }`);
  return raw.flags?.[name]?.on === true;
}

import { pathToFileURL } from "node:url";
import { realpathSync } from "node:fs";
// #1373: RELATIVE, not `@a11ign/screenreader-fleet/cli-flags`, so that this file also loads before
// `pnpm install`, where a package specifier dies.
import { refuseUnknownFlags } from "./lib/cli-flags.ts";
import {
  ACTIVITY_WINDOW_MS, defaultRun, formatStranded, heldByOwner, mainLineCommits,
  recentGitActivity, strandedWork, trackedStatus,
} from "./prune-worktrees-m1.ts";
import { CLOSED_ROW_RELEASE_AGE_MS, MAX_REMOVALS_PER_RUN, PAUSE_BETWEEN_REMOVALS_MS, VERDICT_BUCKET, assessWorktree, claimThenRemove, classify, listOpenPulls, pushSection, readCommit, recoveryNote, rootOf, sleep, ticketHoldFrom } from "./prune-worktrees-m2.ts";
import type { OpenPulls, Recovery, ReportedWorktree } from "./prune-worktrees-m2.ts";
export { CLOSED_ROW_RELEASE_AGE_MS, MAX_REMOVALS_PER_RUN, PAUSE_BETWEEN_REMOVALS_MS, PULL_LIST_LIMIT, SALVAGE_REF_PREFIX, classify, listOpenPulls, salvageTracked, ticketHoldFrom } from "./prune-worktrees-m2.ts";
export type { OpenPulls, Recovery, ReportedWorktree, WorktreeAssessment } from "./prune-worktrees-m2.ts";
export { ACTIVITY_WINDOW_MS, commitsNotOnMain, deliveredOwnCommit, formatStranded, hasOwnBranch, heldByOwner, isContentMerged, mainLineCommits, recentGitActivity, strandedWork, trackedChanges, trackedStatus } from "./prune-worktrees-m1.ts";
export type { StrandedWorktree } from "./prune-worktrees-m1.ts";
if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) {
  main();
}
