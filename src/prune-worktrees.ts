// @ts-check
// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: remove fully-merged, clean linked worktrees, and name every other one as dirty
/**
 * Imports are relative, not package specifiers, so this file loads before `pnpm install`, where a package specifier fails.
 */
/** Ten minutes survives a stash-then-checkout gap and still sweeps a truly abandoned tree within an hour of prune runs. */
export const ACTIVITY_WINDOW_MS = 10 * 60 * 1000;

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import { sandboxGitEnv } from "./lib/git-env.ts";
import { isPrimaryWorktree } from "./lib/primary-worktree.ts";
import { OPEN_PR_HOLD_FLAG } from "./lib/open-pr-hold-flag.ts";
import { cleanliness, detachedMergeStatus, ignoredByAuthority, isWorkingTreeClean, mergeStatus, parseWorktreeList, primaryWorktreeOf, type WorktreeEntry } from "./lib/worktree-git.ts";
import { listRecordFiles, RECORDS_DIR, sha256OfFile, unverifiedRecords } from "./lib/worktree-records.ts";
import { worktreeOwner } from "./worktree-owner.ts";
import { claimRefusal, defaultGh, recordRemoval, rowsClosed, type Gh } from "./worktree-removal.ts";
import { readOpenPullHeads, type OpenPullHeads } from "./ticket-port/open-pull-heads.ts";
import { SESSION_PREFIX } from "./project-vocabulary.ts";
import { REPO } from "./project-identity.ts";
import { stateEntryPath } from "./host-config.ts";
import { ticketWorktreeHold, type TicketHold } from "./ticket-mode/worktree-hold.ts";

/**
 * #3850: HOW LONG A TREE WHOSE ROW HAS CLOSED MUST BE UNTOUCHED BEFORE ITS STAMP STOPS HOLDING IT. `heldByOwner` reads `.a11y-owner`,
 * a COPY of a claim nobody releases, so a tree whose row closed and whose session ended stayed HELD for ever: the 2026-10-06 run
 * refused 269 of 336 worktrees for that reason. The row's state is the fact and the stamp is the copy, so a CLOSED row plus this much
 * git quiet is "the session is gone". SIX HOURS IS A CHOICE, NOT A MEASUREMENT: it is longer than the ten-minute window that guards
 * a command (#220) and than the idle of a session between wakes that #2020 describes in hours, and short enough that a finished tree
 * does not stand through a working day of new claims. The row being closed, not the clock, is what makes a tree finished.
 */
export const CLOSED_ROW_RELEASE_AGE_MS = 6 * 60 * 60 * 1000;

/**
 * #3850: THE MOST TREES ONE RUN REMOVES. Deleting a tree is a `node_modules` unlink, and 336 of them at once is the I/O burst that
 * helped hang the host on 2026-10-06 (#3846). A backlog drains over the hourly runs instead: 25 a run clears the 269 refused in
 * about eleven, and the unit runs niced.
 */
export const MAX_REMOVALS_PER_RUN = 25;

/**
 * #3850: the pause between two removals in one run, so the unlinks do not arrive back to back. SHORT ON PURPOSE: the unit's `Nice=19` and
 * `IOSchedulingClass=idle` are what keep a removal from competing with a session; this only stops twenty-five of them queueing as one burst.
 */
export const PAUSE_BETWEEN_REMOVALS_MS = 250;

/**
 * A synchronous sleep: the whole tool is synchronous, and the pause is the point of the run's shape.
 *
 * @param ms the pause in milliseconds
 */
const sleep: (ms: number) => void = (ms): void => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); };

/** What the removal log names as the asker: this file's own CLI, run hourly by `a11ign-worktree-prune.service`. */
const CALLER = "prune-worktrees.ts";

const defaultRun: (cmd: string, args: string[], opts: { cwd: string; }) => string = (cmd, args, opts): string =>
  execFileSync(cmd, args, { ...opts, env: sandboxGitEnv(), encoding: "utf8" });

export { isPrimaryWorktree, OPEN_PR_HOLD_FLAG };
export { cleanliness, detachedMergeStatus, ignoredByAuthority, isWorkingTreeClean, mergeStatus, parseWorktreeList, primaryWorktreeOf, type WorktreeEntry };
export { listRecordFiles, RECORDS_DIR, sha256OfFile, unverifiedRecords };

export type WorktreeAssessment = { path: string, branch: string | null, merge: "merged" | "not-merged" | "unknown", workingTreeClean: boolean | "unknown", contentMerged: boolean, recentlyActive: boolean | "unknown", ignorable: string[], };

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

/** `recovery` is the line a removed DIRTY tree prints (#4620) and `salvaged` the refs it was pinned under; `reason` is why a DIRTY one stayed. */
export type ReportedWorktree = { path: string, branch: string | null, cleared?: string[], recovery?: string, salvaged?: string[], reason?: string };
export type PruneReport = { removed: ReportedWorktree[], records: (ReportedWorktree & { reason: string })[], held: (ReportedWorktree & { reason: string })[], dirty: ReportedWorktree[], cherryPicked: ReportedWorktree[], inconclusive: ReportedWorktree[], active: ReportedWorktree[], skippedPrimary: string | null, unexamined: number, };

/**
 * THE SESSION PREFIXES THAT NO LONGER RUN -- #933.
 *
 * A branch prefix names the session that cut it, and a worktree whose prefix names a RETIRED session is the
 * case with nobody to ask: the work is stranded rather than in progress. Measured on this host 2026-09-12,
 * three of the seven worktrees holding uncommitted tracked work were `dispatcher`'s.
 *
 * A CONSTANT AND NOT A DERIVATION, deliberately. The org's shape is a decision, not a fact in the tree --
 * deriving it would mean asking GitHub which `session:` labels are in use, which makes a local report
 * depend on the network and on a tracker state that lags the decision. The reason lives here instead:
 * `dispatcher` and `lead` were retired when the org moved to five sessions (ceo, product-manager,
 * orchestrator, worker-capture, worker-judge); `agent/` is the live prefix every one of them uses.
 */
const RETIRED_BRANCH_PREFIXES = ["dispatcher/", "lead/"];

/**
 * `mergeStatus`'s three answers, preserved as three. `=== "merged"` is the shape that destroyed it:
 * `"unknown" === "merged"` is `false`, so a merge status nobody could read became "the answer is no".
 *
 * @param status the answer `mergeStatus` gave: merged, not-merged or unknown
 */
const mergedTristate = (status: string): boolean | "unknown" => (status === "unknown" ? "unknown" : status === "merged");

export type StrandedWorktree = { path: string, branch: string | null, files: number, insertions: number, deletions: number, onMain: boolean | "unknown", commitsAhead: number | "unknown", retiredSession: boolean };

/**
 * #4620: WHERE A DIRTY TREE'S WORK IS PINNED BEFORE THE TREE IS REMOVED, and the one place this tool writes a ref. `refs/salvage/*` is
 * never pruned by this tool (nor read as a branch by anything here): the ref is the work, and a person decides when it goes.
 */
export const SALVAGE_REF_PREFIX = "refs/salvage/";

/** A salvage commit is authored by the tool, so a host with no git identity configured can still make one and the author names its origin. */
const SALVAGE_IDENTITY = ["-c", "user.name=prune-worktrees", "-c", "user.email=prune-worktrees@localhost"];

/** What a DIRTY tree needs before removal: `salvage` is whether tracked edits must be pinned first; `ignorable` is `cleanliness`'s. */
export type Recovery = { head: string, branch: string | null, salvage: boolean, ignorable: string[], intentToAdd: string[] };
export type RecoveryVerdict = { into: "recoverable", recovery: Recovery } | { into: "dirty", reason: string } | { into: "active" } | { into: "inconclusive" };

/**
 * Which `PruneReport` bucket a `classify` verdict other than `"remove"` lands in.
 * @type {Record<"dirty" | "cherry-picked" | "inconclusive" | "active",
 *   "dirty" | "cherryPicked" | "inconclusive" | "active">}
 */
const VERDICT_BUCKET: Record<"dirty" | "cherry-picked" | "inconclusive" | "active", "dirty" | "cherryPicked" | "inconclusive" | "active"> = {
  active: "active", "cherry-picked": "cherryPicked", inconclusive: "inconclusive", dirty: "dirty",
};

/** How many open PRs one listing reads. A listing that fills the limit may be short, so it is refused rather than trusted. */
export const PULL_LIST_LIMIT = 1000;

/** `read: false` carries the reason; a failed listing is never an empty list, because "could not read" is not "nobody has a PR open". */
export type OpenPulls = OpenPullHeads;

/** The canary state file's name: `CANARY_STATE_FILE` in org-health.ts. The open-PR test writes that name and reads it back through `openPrHoldOn`. */
const CANARY_FILE = "machinery-canary.json";

export type PruneContext = { repoRoot: string, run: typeof defaultRun, now: number, dryRun: boolean, primaryPath: string | null, mainLine: Set<string> | null, report: PruneReport, hash?: (file: string) => string, rowsClosed: typeof rowsClosed, pause: () => void, remove: (path: string, deps: { run: typeof defaultRun }) => void, claim?: typeof claimRefusal, record?: typeof recordRemoval, removeByRef: boolean, openPulls: OpenPulls | null, ticketHold: TicketHold, };

/**
 * The default is the listing: a dry run unless `--apply` is passed, because a command whose name reads as a report is one somebody runs to look.
 * The stranded-work report prints on every run, `--apply` included, because a refusal nobody reads protects nothing.
 */
async function main() {
  refuseUnknownFlags(["--apply"],
    { entry: import.meta.url, command: "node packages/agent-org/src/prune-worktrees.ts" });
  const dryRun = !process.argv.includes("--apply");
  const root = rootOf(process.argv);
  const tickets = await ticketHoldFrom();
  const report = pruneWorktrees(root, { dryRun, maxRemovals: MAX_REMOVALS_PER_RUN, pauseMs: PAUSE_BETWEEN_REMOVALS_MS, removeByRef: true, holdOpenPr: await openPrHoldOn(), ticketHold: tickets.hold });
  process.stdout.write((dryRun ? formatDryRunReport(report) : formatAppliedReport(report)) + "\n");
  if (tickets.notice !== null) process.stdout.write(`${tickets.notice}\n`);
  process.stdout.write(`\n${formatStranded(strandedWork(root))}\n`);
}

/** The directory the prune walks from: the positional argument in `argv` when it names a directory, and where the process is otherwise. */
function rootOf(argv: string[]): string {
  const repoRoot = argv.slice(2).find((a) => !a.startsWith("--")) ?? process.cwd();
  return statSync(repoRoot).isDirectory() ? repoRoot : process.cwd();
}

/**
 * Every worktree holding uncommitted tracked work, with what a reader needs to dispose of it.
 *
 * **It reports and never deletes.** `pruneWorktrees` already refuses a dirty worktree correctly; the gap
 * #933 names is that nobody hears the refusal, so this is a separate read over the same list.
 *
 * AND IT DOES NOT TOUCH `isWorkingTreeClean`, which is the tempting change and the wrong one: that
 * predicate decides REMOVAL, and narrowing it to tracked files would turn "refused, there are untracked
 * files here" into "removed". A narrowing that is right for a report is a deletion when it is wired to a
 * delete.
 *
 * A worktree that cannot be read is counted apart and never as clean, because it needs a different action than a stranded change. The commit count sits beside the merge flag, because a merged flag cannot tell work in progress from a leftover, and an unreadable status stays unknown rather than becoming not merged.
 * @param repoRoot the string
 * @param [deps]
 * @param deps.run the run
 */
export function strandedWork(repoRoot: string, { run = defaultRun }: { run?: typeof defaultRun; } = {}): { examined: number; stranded: StrandedWorktree[]; unreadable: string[]; } {
  const entries = parseWorktreeList(run("git", ["worktree", "list", "--porcelain"], { cwd: repoRoot }));
  const stranded: StrandedWorktree[] = [];
  const unreadable: string[] = [];
  let examined = 0;
  for (const entry of entries) {
    if (isPrimaryWorktree(entry.path)) continue;
    examined += 1;
    const { branch } = entry;
    const changes = trackedChanges(entry.path, { run });
    if (changes === "unknown") { unreadable.push(entry.path); continue; }
    if (changes.files === 0) continue;
    stranded.push({
      path: entry.path,
      branch: entry.branch,
      ...changes,
      onMain: branch === null ? "unknown" : mergedTristate(mergeStatus(repoRoot, branch, { run })),
      commitsAhead: entry.branch === null ? "unknown" : commitsNotOnMain(repoRoot, entry.branch, { run }),
      retiredSession: branch !== null && RETIRED_BRANCH_PREFIXES.some((prefix) => branch.startsWith(prefix)),
    });
  }
  return { examined, stranded, unreadable };
}

/**
 * How many commits `branch` has that `origin/main` does not. `"unknown"` when the question cannot be asked
 * -- never 0, because "no commits ahead" and "could not compare" are the two answers this repository has
 * most often conflated, and here they are the difference between "this is all the work there is" and
 * "I have no idea what this is".
 * @param repoRoot the string
 * @param branch the string
 * @param [deps]
 * @param deps.run the run
 */
export function commitsNotOnMain(repoRoot: string, branch: string, { run = defaultRun }: { run?: typeof defaultRun; } = {}): number | "unknown" {
  try {
    const count = Number(run("git", ["rev-list", "--count", `origin/main..${branch}`], { cwd: repoRoot }).trim());
    return Number.isInteger(count) ? count : "unknown";
  } catch {
    return "unknown";
  }
}

/**
 * The uncommitted work in one worktree, counted over MODIFIED TRACKED FILES ONLY.
 *
 * **This is the whole value of the report and it is a narrowing, not a filter of convenience.** Measured
 * on this host 2026-09-12: 58 worktrees, **38** with something uncommitted, **7** with modified tracked
 * files, and the other 31 carry `.metadata_never_index` and nothing else -- macOS Spotlight, in every
 * worktree, for ever. A report that names 38 is a report nobody reads, and the six entries that matter are
 * invisible inside it.
 *
 * `??` lines are EXCLUDED, which is the narrowing, and that is a real loss: a brand-new file nobody has
 * added is uncommitted work too. It is taken deliberately, because the noise is 100% untracked and the
 * signal would be buried. `git add -N` promotes such a file into this report, which is the documented way
 * to make it visible.
 *
 * The diff is taken against HEAD so staged and unstaged changes count together. An unreadable tree is unknown rather than zero, because a failed read and an empty tree are different reports.
 * @param worktreePath the string
 * @param [deps]
 * @param deps.run the run
 */
export function trackedChanges(worktreePath: string, { run = defaultRun }: { run?: typeof defaultRun; } = {}): { files: number; insertions: number; deletions: number; } | "unknown" {
  try {
    const status = run("git", ["status", "--porcelain"], { cwd: worktreePath });
    const files = status.split("\n").filter((line) => line.trim() !== "" && !line.startsWith("??")).length;
    if (files === 0) return { files: 0, insertions: 0, deletions: 0 };
    const shortstat = run("git", ["diff", "--shortstat", "HEAD"], { cwd: worktreePath });
    const insertions = Number(/(\d+) insertion/.exec(shortstat)?.[1] ?? 0);
    const deletions = Number(/(\d+) deletion/.exec(shortstat)?.[1] ?? 0);
    return { files, insertions, deletions };
  } catch {
    return "unknown";
  }
}

/**
 * The stranded-work report, with its EXAMINED COUNT in the first line -- #933.
 *
 * "6 of 81 worktrees" and "6" are different claims, and only the first can be wrong in a way a reader
 * notices: a sweep that walked nothing reports no stranded work, which is the cleanest possible output and
 * indistinguishable from a clean host. The count is the part that makes the zero mean something.
 *
 * @param report what `strandedWork` found
 * @param report.examined how many worktrees were looked at
 * @param report.stranded the worktrees holding uncommitted tracked changes
 * @param report.unreadable the paths of the worktrees that could not be read
 */
export function formatStranded({ examined, stranded, unreadable = [] }: ReturnType<typeof strandedWork>): string {
  const head = `${examined} worktree(s) examined, ${stranded.length} carry uncommitted TRACKED changes`
    + (unreadable.length > 0 ? `, ${unreadable.length} COULD NOT BE READ (${unreadable.join(", ")})` : "")
    + " (untracked-only trees are not listed: macOS writes `.metadata_never_index` into every one)";
  if (stranded.length === 0) return `${head}.`;
  const lines = [`${head} -- NOTHING HAS BEEN REMOVED, this section only reports:`];
  for (const worktree of stranded) {
    const where = worktree.commitsAhead === "unknown" ? "detached, no branch to place"
      : worktree.commitsAhead === 0
        ? `its branch adds no commit origin/main lacks${worktree.onMain ? "" : " (and is not an ancestor of it)"}`
          + " -- the uncommitted change is ALL the work there is"
        : `its branch has ${worktree.commitsAhead} commit(s) origin/main lacks`
          + (worktree.onMain ? ", though its tip is an ancestor" : " -- an unfinished unit");
    lines.push(`  ${worktree.path}`);
    lines.push(`    ${worktree.branch ?? "detached"} -- ${worktree.files} tracked file(s), +${worktree.insertions} -${worktree.deletions}; ${where}`
      + (worktree.retiredSession ? "; BRANCH PREFIX NAMES A RETIRED SESSION -- nobody to ask" : ""));
  }
  return lines.join("\n");
}

/**
 * What `main()` prints on a dry run. WOULD REMOVE versus REMOVED, never the same word. A listing that says "removed" is indistinguishable
 * from a run that removed, and the whole purpose of the dry run is that a session can read the list one cycle before its directory disappears.
 *
 * @param report the run's report
 */
export function formatDryRunReport(report: PruneReport) {
  return reportText(report, `WOULD REMOVE ${report.removed.length} worktree(s) -- nothing has been removed; pass --apply to `
    + "remove them, and announce the list one cycle first so no session loses its working directory:");
}

/**
 * The report's lines after the header that says what the run did.
 * Paths the prune clears itself are named here, because a delete nobody can see in the log is the shape this file exists to end.
 *
 * @param report the run's report
 * @param header the line that opens the report
 */
function reportText(report: PruneReport, header: string) {
  const lines = [header];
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
 * Appends a header plus one indented line per entry, and nothing at all when `entries` is empty.
 *
 * @param lines the report's lines, added to in place
 * @param entries the worktrees to list
 * @param header the line that introduces them
 */
function pushSection(lines: string[], entries: ReportedWorktree[], header: string) {
  if (entries.length === 0) return;
  lines.push(header);
  for (const e of entries) lines.push(`  ${e.path}  (${e.branch ?? "detached"})${e.reason === undefined ? "" : `: ${e.reason}`}`);
}

/**
 * What `main()` prints. EXPORTED for #1373's test: a fixture cannot be made to look inactive through argv,
 * because the CLI's own `git status` rewrites the index `recentGitActivity` dates it by.
 *
 * @param report the run's report
 */
export function formatAppliedReport(report: PruneReport) {
  return reportText(report, `removed ${report.removed.length} worktree(s):`);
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
 * Every commit on `origin/main`'s own first-parent line, as a Set -- the commits main HAS rather than the
 * commits main has MERGED. `null` when the walk could not be made at all, which `heldByOwner` treats as a
 * refusal for a stamped tree and never as "it has delivered": the tristate this file keeps everywhere.
 *
 * Asked ONCE per prune run rather than once per worktree, because it is the same answer for all of them.
 *
 * @param repoRoot the string
 * @param [deps]
 * @param deps.run the run
 */
export function mainLineCommits(repoRoot: string, { run = defaultRun }: { run?: typeof defaultRun; } = {}): Set<string> | null {
  try {
    const out = run("git", ["rev-list", "--first-parent", "origin/main"], { cwd: repoRoot });
    return new Set(out.split("\n").map((line) => line.trim()).filter((line) => line !== ""));
  } catch {
    return null;
  }
}

/**
 * Every open PR of the repo, or the reason they could not be read. The read is `readOpenPullHeads` (ticket-port); the runner is
 * `defaultGh`, whose spawn lives in worktree-removal.ts with the other removal reads.
 * @param [deps]
 * @param deps.gh the Gh
 */
export function listOpenPulls({ gh = defaultGh }: { gh?: Gh; } = {}): OpenPulls {
  return readOpenPullHeads(REPO, gh, PULL_LIST_LIMIT);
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
  const { report, run } = ctx;
  const reported: ReportedWorktree = { path: entry.path, branch: entry.branch };
  const assessment = assessWorktree(ctx.repoRoot, entry, { run, now: ctx.now, ignoreAuthority: ctx.primaryPath });
  const { recovery, stop } = recoveryOrBucket(assessment, entry, ctx);
  if (stop) return;
  const ignorable = recovery !== null ? recovery.ignorable : assessment.ignorable;
  if (heldByChecks(entry, reported, ctx)) return;
  if (recordsRefuse(entry, reported, ctx)) return;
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
 * @param entry the tree whose branch and owner label are checked
 * @param listing the open pull requests, or the reason they could not be read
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
 * @param entry the tree being decided
 * @param ctx the run's context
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
 * #2020: whether `worktreePath` is a tree a session still holds -- see the block header above.
 *
 * A session stays idle between wakes for hours, which the ten-minute window cannot span, so a stamped tree is held by its delivery state rather than by the window.
 * A tree with no recorded owner is not held, because no stamp means nobody said it is theirs, and inventing one would name whoever ran the prune.
 * The detached check comes first because it does not depend on delivery: a standing tree stays held after its own work merges. An unanswered question also refuses.
 *
 * @param worktreePath the string
 * @param mainLine the Set or literal
 * @param [deps]
 * @param deps.run the run
 * @param deps.owner the owner
 */
export function heldByOwner(worktreePath: string, mainLine: Set<string> | null, { run = defaultRun, owner = worktreeOwner }: { run?: typeof defaultRun; owner?: typeof worktreeOwner; } = {}): { refused: false; } | { refused: true; reason: string; } {
  const who = owner(worktreePath);
  if (who === null) return { refused: false };
  const branched = hasOwnBranch(worktreePath, { run });
  if (branched !== true) {
    return { refused: true, reason: `${worktreePath} is stamped ${who} and ${branched === false
      ? "its HEAD is detached -- it has no branch of its own, so it is a STANDING checkout a session moves "
        + "between rows, and its work merging does not mean the session has finished with it (#2149)"
      : "whether it has a branch of its own could not be determined"}. Refusing to remove it` };
  }
  const delivered = deliveredOwnCommit(worktreePath, mainLine, { run });
  if (delivered === true) return { refused: false };
  if (delivered === "unknown") {
    return { refused: true, reason: `${worktreePath} is stamped ${who} and whether its branch has delivered a `
      + "commit of its own could not be determined -- refusing to remove a stamped tree on an unanswered "
      + "question, never guessing that it is finished" };
  }
  return { refused: true, reason: `${worktreePath} is stamped ${who} and its HEAD is a commit on origin/main's own `
    + "first-parent line -- the branch has delivered no commit of its own, so this is a tree a session "
    + "CLAIMED and has not finished with, not one whose work has landed. Refusing to remove it" };
}

/**
 * Whether this worktree's HEAD names a branch. A DETACHED HEAD is the mark of a standing tree (#2149): it
 * was never given a branch, so no merge can mean it is finished.
 *
 * `rev-parse --abbrev-ref HEAD` prints `HEAD` for a detached checkout and the branch name otherwise; a
 * failure is `"unknown"`, never `true` -- an unanswered question must not read as "a disposable row tree".
 *
 * @param worktreePath the string
 * @param [deps]
 * @param deps.run the run
 */
export function hasOwnBranch(worktreePath: string, { run = defaultRun }: { run?: typeof defaultRun; } = {}): boolean | "unknown" {
  try {
    const name = run("git", ["rev-parse", "--abbrev-ref", "HEAD"], { cwd: worktreePath }).trim();
    return name === "" ? "unknown" : name !== "HEAD";
  } catch {
    return "unknown";
  }
}

/**
 * Whether this worktree's HEAD is a commit its own branch produced (one main reached by MERGING it),
 * rather than a commit that was already on main's line when the tree was made.
 *
 * @param worktreePath the string
 * @param mainLine the Set or literal
 * @param [deps]
 * @param deps.run the run
 */
export function deliveredOwnCommit(worktreePath: string, mainLine: Set<string> | null, { run = defaultRun }: { run?: typeof defaultRun; } = {}): boolean | "unknown" {
  if (mainLine === null) return "unknown";
  try {
    const head = run("git", ["rev-parse", "HEAD"], { cwd: worktreePath }).trim();
    return head === "" ? "unknown" : !mainLine.has(head);
  } catch {
    return "unknown";
  }
}

/**
 * Whether `worktreePath` shows GIT ACTIVITY within `windowMs` of `now` -- the mtime of its own PRIVATE
 * gitdir's `index`, `HEAD` and `logs/HEAD` (whichever exist), newest wins. TRISTATE for the same reason
 * as `mergeStatus`/`isWorkingTreeClean`: `git rev-parse --absolute-git-dir` failing (a corrupted worktree,
 * a `.git` file pointing nowhere) must read `"unknown"`, never `false` -- collapsing "could not check"
 * into "no recent activity" is exactly the shape this row exists to close, one layer further in.
 *
 * NAMED FAILURE MODE (see this file's own header for why this signal over the other two candidates): a
 * session editing files through a non-git tool, with no `git add`/`stash`/`commit`/`checkout` inside the
 * window, is invisible to this check and could still be pruned. Narrower than the incident this closes,
 * not a claim of completeness.
 *
 * @param worktreePath the string
 * @param [deps]
 * @param deps.run the run
 * @param deps.now the time the window is measured back from
 * @param deps.windowMs how recent counts as active, in milliseconds
 */
export function recentGitActivity(worktreePath: string, { run = defaultRun, now = Date.now(), windowMs = ACTIVITY_WINDOW_MS }: { run?: typeof defaultRun; now?: number; windowMs?: number; } = {}): boolean | "unknown" {
  let gitDir: string;
  try {
    gitDir = run("git", ["rev-parse", "--absolute-git-dir"], { cwd: worktreePath }).trim();
  } catch {
    return "unknown";
  }
  const candidates = ["index", "HEAD", join("logs", "HEAD")].map((f) => join(gitDir, f));
  let newestMtimeMs = -Infinity;
  let sawAny = false;
  for (const path of candidates) {
    try {
      const mtimeMs = statSync(path).mtimeMs;
      sawAny = true;
      newestMtimeMs = Math.max(newestMtimeMs, mtimeMs);
    } catch {
      // eslint-disable-next-line clean-code-book/ai-no-inline-comments -- an empty catch gives its reason (no-empty)
      // this particular file may legitimately not exist (e.g. no reflog yet) -- only ALL missing is unknown
    }
  }
  if (!sawAny) return "unknown";
  return now - newestMtimeMs < windowMs;
}

/**
 * #2782: THE ROW'S CLAIM, LAST OF THE REFUSALS BECAUSE IT IS THE ONLY ONE THAT COSTS AN API CALL and is asked only of a tree every
 * other check has passed; then the removal itself, with its log line. `.a11y-owner` (read by `heldByOwner`) is the COPY of the claim
 * that a claim's re-creation can lose; the `session:` label on the row is the fact itself.
 *
 * A dry run skips only the removal, so its listing comes from the same predicate as a real run. A merged, clean tree can still be somebody's working directory, which no branch check can see, so the row's claim is asked first. Ignored paths are cleared before removal or git refuses it, and a tree that cannot be cleared is dirty.
 *
 * @param reported the worktree being removed, as the report listed it
 * @param ignorable the untracked paths `cleanliness` established today's `main` ignores
 * @param deps `claim` and `record` default to the real ones
 * @param deps.claim `claim` and `record` default to the real ones
 * @param deps.dryRun the boolean
 * @param deps.run the run
 * @param deps.record `claim` and `record` default to the real ones
 * @param deps.remove the function
 * @param deps.recovery the Recovery or literal
 * @param deps.repoRoot the string
 * @param deps.now the number
 * @returns (#4620: with `recovery`, a refusal says why)
 */
function claimThenRemove(reported: ReportedWorktree, ignorable: string[], { claim = claimRefusal, dryRun, run, remove, record = recordRemoval, recovery = null, repoRoot = "", now = 0 }: {
        claim?: typeof claimRefusal; dryRun: boolean; run: typeof defaultRun; record?: typeof recordRemoval;
        remove: (path: string, deps: { run: typeof defaultRun; }) => void;
        recovery?: Recovery | null; repoRoot?: string; now?: number;
    }): { into: "removed"; salvaged?: string[]; } | { into: "dirty"; reason?: string; } | { into: "held"; reason: string; } {
  const claimed = claim(reported);
  if (claimed.refused) return { into: "held", reason: claimed.reason };
  if (dryRun) return { into: "removed" };
  if (recovery !== null) return removeByRecovery(reported, ignorable, recovery, { run, remove, record, repoRoot, now });
  const removal = removeAndRecord(reported, ignorable, { run, remove, record });
  if (removal.done) return { into: "removed" };
  return removal.logged ? { into: "dirty" }
    : { into: "held", reason: "the removal log could not be written -- a delete nobody can see is refused (#2782)" };
}

/**
 * #2782: THE REMOVAL, WITH ITS LINE. One `removing` line BEFORE the delete and one `removed` or `failed` after it, so the
 * log names a tree whose removal was begun and never finished, and so a crash mid-delete is still a line. A log that cannot be
 * written REFUSES the removal (`logged: false`): a delete nobody can see is the defect this row exists to end.
 *
 * @param reported the worktree being removed, as the report listed it
 * @param ignorable the untracked paths `cleanliness` established today's `main` ignores
 * @param deps `reason` is the log's: "merged, clean ..." unless #4620 removed the tree by a ref
 * @param deps.run the run
 * @param deps.remove the function
 * @param deps.record the record
 * @param deps.reason `reason` is the log's: "merged, clean ..." unless #4620 removed the tree by a ref
 */
function removeAndRecord(reported: ReportedWorktree, ignorable: string[], { run, remove, record, reason = "merged, clean, inactive and not held" }: {
        run: typeof defaultRun; remove: (path: string, deps: { run: typeof defaultRun; }) => void;
        record: typeof recordRemoval; reason?: string;
    }): { done: true; } | { done: false; logged: boolean; } {
  const line = { path: reported.path, branch: reported.branch, caller: CALLER, reason };
  try {
    record({ ...line, event: "removing" });
  } catch {
    return { done: false, logged: false };
  }
  try {
    const cleared = removeWorktree(reported.path, ignorable, { run, remove });
    record({ ...line, event: cleared ? "removed" : "refused", detail: cleared ? undefined : "could not clear the ignored entries" });
    return cleared ? { done: true } : { done: false, logged: true };
  } catch (cause) {
    record({ ...line, event: "failed", detail: (cause as Error).message });
    throw cause;
  }
}

/**
 * Clear first, then remove -- and report a tree whose ignorable paths could not be cleared as NOT removed,
 * so the caller buckets it exactly where the stale rule used to put it. A tree that cannot be made
 * removable is refused; it is never forced.
 *
 * @param worktreePath the tree to remove
 * @param ignorable the untracked paths to clear first
 * @param deps the git runner and the removal
 * @param deps.run the git runner
 * @param deps.remove the function that removes the tree
 *
 * The removal never passes --force, because git's own refusal of a modified tree is a guard of its own and catches a tree this file misclassified.
 */
function removeWorktree(worktreePath: string, ignorable: string[], { run, remove }: { run: typeof defaultRun; remove: (path: string, deps: { run: typeof defaultRun; }) => void; }): boolean {
  if (!clearIgnorable(worktreePath, ignorable, { run })) return false;
  remove(worktreePath, { run });
  return true;
}

/**
 * #2012: remove the untracked paths `cleanliness` established today's `main` ignores, so `git worktree
 * remove` -- which runs its own `git status` in the tree -- does not refuse the very tree this run just
 * decided to take. `false` when git could not clear them, which the caller buckets as DIRTY: a tree that
 * cannot be made removable is refused, never forced.
 *
 * ONE PATHSPEC PER PATH, and `-x` because these paths are ignored by the authority but not necessarily by
 * the tree -- `git clean` reads the tree's own rules, which are the stale ones. The pathspec is what keeps
 * this honest: nothing outside the list `cleanliness` returned can be reached.
 *
 * VERIFIED, because the alternative would be catastrophic here: a worktree's `node_modules` is a SYMLINK
 * into the primary's, and `git clean` removes the LINK and not its target (reproduced with content behind
 * the link, 2026-09-23). A recursive delete that followed the link would empty the primary's
 * `node_modules` on the hourly timer.
 *
 * @param worktreePath the tree whose ignored paths are cleared
 * @param ignorable the untracked paths the primary checkout ignores
 * @param deps the git runner
 * @param deps.run the git runner
 *
 * @returns whether the tree is now clear of them
 */
function clearIgnorable(worktreePath: string, ignorable: string[], { run }: { run: typeof defaultRun; }): boolean {
  if (ignorable.length === 0) return true;
  try {
    run("git", ["clean", "-fdx", "--", ...ignorable], { cwd: worktreePath });
    return true;
  } catch {
    return false;
  }
}

/**
 * #4620: THE REMOVAL OF A DIRTY TREE, AFTER ITS WORK IS A REF. The salvage comes AFTER the row's claim (a tree the claim refuses is
 * never salvaged, so no ref is left for a tree that stays) and BEFORE the log line, so the line names the refs; the pinned edits are
 * then discarded (`discardPinnedEdits`) so git's own guard, which refuses a modified tree, is satisfied without `--force`. A removal git
 * refuses (a lock, a submodule, an edit that arrived since the salvage) buckets the tree as DIRTY with git's own words: it never
 * ends the run, which would put the same tree at the front of every hour's walk and starve the ones behind it.
 *
 * The discard runs inside the logged removal, so the destructive step is a line in the log.
 *
 * @param reported the worktree being removed, as the report listed it
 * @param ignorable the untracked paths `cleanliness` established today's `main` ignores
 * @param recovery what the dirty tree needs before removal, from the recovery read
 * @param deps the git runner, the removal, the record and the repository
 * @param deps.run the git runner
 * @param deps.remove the function that removes the tree
 * @param deps.record the removal log
 * @param deps.repoRoot the repository the refs are written in
 * @param deps.now the time the refs are named with, in milliseconds
 */
function removeByRecovery(reported: ReportedWorktree, ignorable: string[], recovery: Recovery, { run, remove, record, repoRoot, now }: {
        run: typeof defaultRun; remove: (path: string, deps: { run: typeof defaultRun; }) => void;
        record: typeof recordRemoval; repoRoot: string; now: number;
    }): { into: "removed"; salvaged?: string[]; } | { into: "dirty"; reason: string; } | { into: "held"; reason: string; } {
  let salvaged: string[] | undefined;
  let edits: string | null = null;
  if (recovery.salvage) {
    const made = salvageTracked(reported.path, repoRoot, recovery, { run, now });
    if ("reason" in made) return { into: "dirty", reason: made.reason };
    salvaged = made.refs;
    edits = made.edits;
  }
  const reason = salvaged !== undefined
    ? `dirty tree removed once its tracked changes were pinned under ${salvaged.join(", ")} (#4620)`
    : `dirty tree removed once its commits read back as refs/heads/${recovery.branch} at ${recovery.head} (#4620)`;
  try {
    const discardThenRemove = (path: string, deps: { run: typeof defaultRun; }) => {
      if (edits !== null) discardPinnedEdits(path, edits, run);
      remove(path, deps);
    };
    const removal = removeAndRecord(reported, ignorable, { run, remove: discardThenRemove, record, reason });
    if (removal.done) return { into: "removed", salvaged };
    return removal.logged ? { into: "dirty", reason: "the ignored entries could not be cleared" }
      : { into: "held", reason: "the removal log could not be written -- a delete nobody can see is refused (#2782)" };
  } catch (cause) {
    const refs = salvaged !== undefined ? `; its work stays at ${salvaged.join(", ")}` : "";
    return { into: "dirty", reason: `git refused the removal (${(cause as Error).message.split("\n")[0]})${refs}` };
  }
}

/**
 * #4620: THE SALVAGE. Pins what the tree holds that no branch does, READS EACH REF BACK, and only then reports the refs the caller
 * may remove the tree on. A DETACHED head is pinned first (`<name>-<hash>-head-<epoch>`); tracked edits are `git stash create`d (tracked
 * only: no `-u`, so an untracked pile is never swept in) and pinned as `<name>-<hash>-<epoch>`, where `<hash>` is `salvageTreeKey`'s
 * digits of the path. Nothing here moves the working tree, the index or any existing ref.
 *
 * IDEMPOTENT, because the prune is hourly and git has guards of its own: a tree salvaged, then refused by `git worktree remove`
 * (a lock, a submodule) is looked at again an hour later, and writing a second ref for work already pinned would leave 24 a day.
 * An existing ref for the same tree whose commit has the SAME tree object and the same first parent is the same work and is reused.
 *
 * git stash create runs before any ref is written, so a tree it refuses leaves no pin for the next hour to find.
 *
 * @param worktreePath the tree whose work is pinned
 * @param repoRoot the repository the refs are written in
 * @param recovery what the recovery read found
 * @param deps the git runner and the clock
 * @param deps.run the git runner
 * @param deps.now the time the refs are named with, in milliseconds
 *
 * @returns the refs and the commit holding the edits (the one the tree is
 *   then held to, see `discardPinnedEdits`), or why none could be trusted -- the tree then stands, DIRTY
 */
export function salvageTracked(worktreePath: string, repoRoot: string, recovery: Recovery, { run, now }: { run: typeof defaultRun; now: number; }): { refs: string[]; edits: string; } | { reason: string; } {
  const epoch = Math.floor(now / 1000);
  const name = salvageTreeKey(worktreePath);
  const mine = new RegExp(`^${SALVAGE_REF_PREFIX}${name.replace(/[.]/g, "\\.")}-(head-)?\\d+$`);
  try {
    const listed = run("git", ["for-each-ref", "--format=%(refname) %(objectname) %(tree) %(parent)", `${SALVAGE_REF_PREFIX}${name}-*`], { cwd: repoRoot })
      .split("\n").filter((line) => line.trim() !== "").map((line) => line.split(" "))
      .filter(([ref]) => mine.test(ref));
    const created = run("git", [...SALVAGE_IDENTITY, "stash", "create"], { cwd: worktreePath }).trim();
    if (recovery.intentToAdd.length > 0) {
      return { reason: `${intentToAddNote(recovery.intentToAdd)}, which cannot be pinned, so the tree is refused` };
    }
    if (created === "") {
      return { reason: "`git stash create` printed no commit for a tree that reads as carrying tracked changes, so there is nothing to read back" };
    }
    const refs: string[] = [];
    if (recovery.branch === null) {
      const pinned = listed.find(([ref, sha]) => /-head-\d+$/.test(ref) && sha === recovery.head);
      refs.push(pinned !== undefined ? pinned[0] : pinRef(repoRoot, `${SALVAGE_REF_PREFIX}${name}-head-${epoch}`, recovery.head, run));
    }
    const createdTree = run("git", ["rev-parse", "--verify", `${created}^{tree}`], { cwd: repoRoot }).trim();
    const same = listed.find(([ref, , tree, parent]) => !/-head-\d+$/.test(ref) && tree === createdTree && parent === recovery.head);
    refs.push(same !== undefined ? same[0] : pinRef(repoRoot, `${SALVAGE_REF_PREFIX}${name}-${epoch}`, created, run));
    return { refs, edits: same !== undefined ? readCommit(repoRoot, same[0], run) : created };
  } catch (cause) {
    const holds = recovery.intentToAdd.length > 0 ? `${intentToAddNote(recovery.intentToAdd)}; ` : "";
    return { reason: `${holds}its work could not be pinned under ${SALVAGE_REF_PREFIX} and read back (${failureDetail(cause)})` };
  }
}

/**
 * `git rev-parse --verify <rev>^{commit}`'s sha; THROWS when the name does not resolve to a commit.
 *
 * @param cwd the directory git runs in
 * @param rev the ref or sha to resolve
 * @param run the git runner
 */
function readCommit(cwd: string, rev: string, run: typeof defaultRun): string {
  return run("git", ["rev-parse", "--verify", "--quiet", `${rev}^{commit}`], { cwd }).trim();
}

/**
 * Creates `ref` at `sha` (refusing to move one that exists) and reads it back; THROWS unless it reads back as `sha`.
 *
 * @param repoRoot the repository the ref is created in
 * @param ref the ref to create
 * @param sha the commit the ref must point at
 * @param run the git runner
 */
function pinRef(repoRoot: string, ref: string, sha: string, run: typeof defaultRun): string {
  run("git", ["check-ref-format", ref], { cwd: repoRoot });
  run("git", ["update-ref", ref, sha, ""], { cwd: repoRoot });
  const back = readCommit(repoRoot, ref, run);
  if (back !== sha) throw new Error(`${ref} reads back as ${back === "" ? "nothing" : back}, not ${sha}`);
  return ref;
}

/**
 * #4620: WHAT A FAILED GIT COMMAND SAYS, FOR THE LINE THAT NAMES IT. `execFileSync` puts git's own words in `stderr` and only the
 * command line in `message`, so the message alone said "Command failed: git ... stash create" and not the cause. The first 200
 * characters, on one line, so a reader of the report can name the cause without the journal.
 *
 * @param cause the error the failed command threw
 */
function failureDetail(cause: unknown): string {
  const stderr = (cause as { stderr?: unknown }).stderr;
  const said = typeof stderr === "string" ? stderr : Buffer.isBuffer(stderr) ? stderr.toString("utf8") : "";
  const words = said.trim() !== "" ? said : cause instanceof Error ? cause.message : String(cause);
  return words.replace(/\s+/g, " ").trim().slice(0, 200);
}

/**
 * #4620: THE REF COMPONENT THAT NAMES ONE TREE. A directory name is shared (`a/tree`, `b/tree`, the `tree` and `project` under
 * every session's scratchpad), and one run's epoch is shared by every tree it salvages, so the name alone gave two trees one ref.
 * Eight hex digits of the absolute path tell them apart; the name stays first so a reader of `refs/salvage/` still sees which tree.
 *
 * @param worktreePath the tree's absolute path
 */
function salvageTreeKey(worktreePath: string): string {
  return `${salvageTreeName(worktreePath)}-${createHash("sha256").update(worktreePath).digest("hex").slice(0, 8)}`;
}

/**
 * A tree's directory name as one ref component: what git allows, nothing it could mistake for a range, a lock or a hidden name.
 *
 * @param worktreePath the tree's absolute path
 */
function salvageTreeName(worktreePath: string): string {
  const name = basename(worktreePath).replace(/[^A-Za-z0-9._-]+/g, "-").replace(/\.{2,}/g, ".").replace(/^[.-]+/, "");
  return name === "" ? "tree" : name;
}

/**
 * #825: THE INTENT-TO-ADD ENTRIES A TREE HOLDS, NAMED FOR A READER: the count, and the first three paths with the rest counted. `git add -N`
 * records a path in the index with no content, which `git stash create` refuses (`not uptodate. Cannot merge.`), so such a tree is refused
 * and the reason names the entries rather than git's first one alone.
 *
 * @param paths the paths the tree holds with intent to add
 */
function intentToAddNote(paths: string[]): string {
  const shown = paths.slice(0, 3).join(", ");
  const more = paths.length > 3 ? ` and ${paths.length - 3} more` : "";
  return `it holds ${paths.length} intent-to-add ${paths.length === 1 ? "entry" : "entries"} (${shown}${more})`;
}

/**
 * #4620: MAKE THE TREE CLEAN BY DISCARDING EXACTLY WHAT IS PINNED, so `git worktree remove` -- WITHOUT `--force`, which the row
 * forbids and which stays the last guard -- has nothing of the tree's to refuse. Git refuses any tree with a modified tracked file
 * (measured: `contains modified or untracked files, use --force to delete it`), so a salvage that stopped at the ref could never
 * be followed by a removal. THE ORDER IS THE SAFETY: this runs only after `salvageTracked` read every ref back, and it first asks
 * git whether the working tree still EQUALS the pinned commit (`diff --quiet <commit>`: tracked paths only, staged and unstaged
 * alike), so an edit made after the salvage is a refusal rather than a discard. Untracked paths are not touched by `reset --hard`.
 *
 * @param worktreePath the tree whose edits are discarded
 * @param edits the commit `salvageTracked` pinned
 * @param run the git runner
 */
function discardPinnedEdits(worktreePath: string, edits: string, run: typeof defaultRun) {
  try {
    run("git", ["diff", "--quiet", edits], { cwd: worktreePath });
  } catch {
    throw new Error(`the tree changed since its tracked edits were pinned at ${edits.slice(0, 12)}, so they are not all in a ref`);
  }
  run("git", ["reset", "--hard", "--quiet", "HEAD"], { cwd: worktreePath });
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
 * A dirty tree is removable only once its work is a ref this tool can read back: deleting another session's uncommitted work stays refused, and `git worktree remove` never deletes a branch.
 *
 * @param repoRoot the repository the refs are read in
 * @param entry the worktree to examine
 * @param deps the git runner, the clock and the primary checkout
 * @param deps.run the git runner
 * @param deps.now the time activity is measured back from
 * @param deps.ignoreAuthority the primary checkout whose ignore rules decide what is work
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
    // eslint-disable-next-line clean-code-book/ai-no-inline-comments -- an empty catch gives its reason (no-empty)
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
    // eslint-disable-next-line clean-code-book/ai-no-inline-comments -- an empty catch gives its reason (no-empty)
    // an unresolved name is the same answer as one that resolves elsewhere: no ref reads back as HEAD
  }
  if (named === "" || named !== head) {
    return { into: "dirty", reason: `refs/heads/${entry.branch} ${named === "" ? "does not resolve" : `reads ${named.slice(0, 12)}`}, not HEAD ${head.slice(0, 12)}, so no surviving ref holds its commits` };
  }
  return { into: "recoverable", recovery: { head, branch: entry.branch, salvage: status.tracked > 0, ignorable: status.ignorable, intentToAdd: status.intentToAdd } };
}

/**
 * #4620: THE TRACKED CHANGES IN A TREE, SEPARATED FROM ITS UNTRACKED PATHS. `cleanliness` answers one question (is it removable as
 * it stands); a salvage needs two: how many tracked entries there are, and whether any untracked path is WORK (not ignored by the
 * primary). Untracked work is never salvaged -- `stash create` does not carry it and `git worktree remove` refuses it -- so a tree
 * an hourly run does not leave one salvage ref per hour for a tree git will refuse.
 *
 * Intent-to-add paths are listed apart, because `git stash create` cannot pin them.
 *
 * @param worktreePath the string
 * @param [deps]
 * @param deps.run the run
 * @param deps.ignoreAuthority the string or literal
 */
export function trackedStatus(worktreePath: string, { run = defaultRun, ignoreAuthority = null }: { run?: typeof defaultRun; ignoreAuthority?: string | null; } = {}): { tracked: number; untrackedWork: boolean; ignorable: string[]; intentToAdd: string[]; } | "unknown" {
  let status: string;
  try {
    status = run("git", ["status", "--porcelain", "-z"], { cwd: worktreePath });
  } catch {
    return "unknown";
  }
  const entries = status.split("\0").filter((entry) => entry !== "");
  const untracked = entries.filter((entry) => entry.startsWith("?? ")).map((entry) => entry.slice(3));
  const intentToAdd = entries.filter((entry) => entry.startsWith(" A ")).map((entry) => entry.slice(3));
  const ignorable: string[] = [];
  let untrackedWork = false;
  for (const path of untracked) {
    const ignored = ignoreAuthority === null ? false : ignoredByAuthority(ignoreAuthority, path, { run });
    if (ignored === "unknown") return "unknown";
    if (ignored) ignorable.push(path);
    else untrackedWork = true;
  }
  return { tracked: entries.length - untracked.length, untrackedWork, ignorable, intentToAdd };
}

/**
 * The four facts `classify` needs about one non-primary worktree entry.
 *
 * `contentMerged` is only computed when `merge` is `"not-merged"` (a real, resolved "no") -- `git cherry`
 * is meaningless for a detached, already-merged, or UNKNOWN-status worktree, and skipping it there is not
 * an optimisation, it is avoiding a question that does not apply, or that the first question already
 * failed to answer.
 *
 * `recentlyActive` (#220) is only computed when `merge === "merged"` and `workingTreeClean` -- the ONLY
 * case where its answer changes the verdict (`classify` never reads it otherwise). Defaults to `false`
 * (never "unknown") when skipped, so a dirty or cherry-picked entry is never misread as inconclusive over
 * a question that does not apply to it.
 *
 * `ignoreAuthority` (#2012) is the checkout whose ignore rules decide whether an untracked path is work
 * -- the primary, so a tree pinned at a commit predating an ignore-rule fix is not refused for ever over
 * a rule `main` has had since. `null` restores the pre-#2012 reading exactly.
 *
 * A branch that reads merged can still have an unmerged working tree, so the working tree is always asked, never skipped on a clean merge status.
 * A detached tree is asked about its commit, because merge-base needs a commit and no branch name.
 *
 * @param repoRoot the repository whose branches are compared with origin/main
 * @param entry the worktree to assess
 * @param deps the git runner and the clock
 * @param deps.run the git runner
 * @param deps.now the time activity is measured back from
 * @param deps.ignoreAuthority the primary checkout whose ignore rules decide what is work
 */
function assessWorktree(repoRoot: string, entry: WorktreeEntry, { run, now, ignoreAuthority = null }: { run: typeof defaultRun; now: number; ignoreAuthority?: string | null; }): Pick<WorktreeAssessment, "merge" | "workingTreeClean" | "contentMerged" | "recentlyActive" | "ignorable"> {
  const merge = entry.branch !== null
    ? mergeStatus(repoRoot, entry.branch, { run })
    : detachedMergeStatus(entry.path, { run });
  const { clean: workingTreeClean, ignorable } = cleanliness(entry.path, { run, ignoreAuthority });
  const contentMerged = entry.branch !== null && merge === "not-merged"
    && isContentMerged(repoRoot, entry.branch, { run });
  const recentlyActive = merge === "merged" && workingTreeClean === true
    ? recentGitActivity(entry.path, { run, now })
    : false;
  return { merge, workingTreeClean, contentMerged, recentlyActive, ignorable };
}

/**
 * Whether every commit `branch` carries beyond its merge-base with `origin/main` has an EQUIVALENT patch
 * already on `origin/main` -- a cherry-pick, not a merge, so `isMergedIntoMain`'s ancestor check reads
 * NOT merged forever even though nothing on the branch is actually missing from history.
 *
 * `git cherry origin/main <branch>` prefixes each commit `-` (patch-id already upstream) or `+` (genuinely
 * new). Only called when `isMergedIntoMain` has already said false, so an EMPTY result here (no commits
 * ahead at all) would itself be a contradiction -- treated as "not content-merged" rather than guessed at,
 * since that shape means something is wrong with the two checks agreeing, not that the branch is clean. An unanswered question is never content-merged.
 *
 * @param repoRoot the string
 * @param branch the string
 * @param [deps]
 * @param deps.run the run
 */
export function isContentMerged(repoRoot: string, branch: string, { run = defaultRun }: { run?: typeof defaultRun; } = {}): boolean {
  let out: string;
  try {
    out = run("git", ["cherry", "origin/main", branch], { cwd: repoRoot });
  } catch {
    return false;
  }
  const lines = out.split("\n").filter((line) => line.trim() !== "");
  if (lines.length === 0) return false;
  return lines.every((line) => line.startsWith("-"));
}

/**
 * Pure: given what is already known about a worktree, which of the FIVE populations is it in?
 *
 * ORDER MATTERS, and the two clauses that used to come first are gone (#671, #696): a detached worktree
 * was refused before anything was measured, and a non-`agent/*` branch was refused unconditionally after
 * it. Both asked about a NAME. What is left asks only about state, and `"unknown"` on ANY of `merge`, `workingTreeClean` or `recentlyActive` is
 * checked before "remove" becomes reachable at all -- INCONCLUSIVE, never silently folded into "not
 * merged" or "dirty". That collapse is a real, measured incident, not a hypothetical: a manual prune
 * script's own `[ "$(git rev-list --count origin/main..branch 2>/dev/null)" != 0 ]` compares an EMPTY
 * result (the count errored) against `0` as unequal, treating "could not tell" as "definitely not merged"
 * -- the same shape this project has paid for repeatedly elsewhere, here inside the very tool meant to
 * enforce hygiene. Only past all three does "cherry-picked" get checked, before the general "dirty"
 * fallback, so a content-identical branch is never lumped in with real, uncaptured work.
 *
 * `recentlyActive` is checked LAST, after merge+clean would otherwise say "remove" -- #220: a tree that is
 * merged and clean but shows GIT ACTIVITY inside the window (see `recentGitActivity`'s own header) is
 * ACTIVE, not removed, because "clean" can mean "finished" or "mid-stash", and only recency tells them
 * apart.
 *
 * IT NO LONGER TAKES `branch` AT ALL, and that is the change stated as plainly as it can be. Two clauses
 * used to read a name -- `if (branch === null) return "dirty"` and `if (isStandingBranch(branch))` -- and
 * between them they decided 54 of 103 worktrees on the live host without consulting a single fact about
 * what those trees contained. Every input to this verdict is now a measurement.
 *
 * Dirty is the fallback, because removing uncommitted work cannot be undone unless its work is a ref.
 * A cherry-picked branch is left for a human, because it reads as not merged while its content is already on main.
 *
 * @param given the facts about the worktree
 * @param given.merge whether its branch, or its commit when it has none, is merged into origin/main
 * @param given.workingTreeClean whether it has no uncommitted work
 * @param given.contentMerged whether its commits are on main under other hashes
 * @param given.recentlyActive whether git was active in it inside the window
 */
export function classify({ merge, workingTreeClean, contentMerged, recentlyActive }: Pick<WorktreeAssessment, "merge" | "workingTreeClean" | "contentMerged" | "recentlyActive">): "remove" | "dirty" | "cherry-picked" | "inconclusive" | "active" {
  if (merge === "unknown" || workingTreeClean === "unknown" || recentlyActive === "unknown") return "inconclusive";
  if (merge === "merged" && workingTreeClean) return recentlyActive ? "active" : "remove";
  if (merge === "not-merged" && contentMerged) return "cherry-picked";
  return "dirty";
}

/**
 * #4620: the report's words for a tree removed by a ref -- `{}` for an ordinary removal -- so the work is findable from the line
 * that says its directory is gone. A dry run has made no ref, so it says one WOULD be.
 * @param recovery what the tree needed before removal, or null for an ordinary removal
 * @param salvaged the refs its tracked changes were pinned under, when they were
 */
function recoveryNote(recovery: Recovery | null, salvaged: string[] | undefined): Pick<ReportedWorktree, "recovery" | "salvaged"> {
  if (recovery === null) return {};
  if (!recovery.salvage) return { recovery: `its commits stay on branch ${recovery.branch} at ${recovery.head.slice(0, 12)}` };
  if (salvaged === undefined) return { recovery: `tracked changes would first be pinned under ${SALVAGE_REF_PREFIX}` };
  return { recovery: `tracked changes salvaged to ${salvaged.join(", ")}`, salvaged };
}

/**
 * HEY-84: the hold over ticket-mode trees, from this machine's ticket settings (the host file `env` names) and the board's queue. Settings that
 * cannot be read (a host without ticket mode) hold nothing, and `notice` is the line that says so: a prune that stopped there would leave every
 * other tree on the host unpruned. Anything else that fails here ends the run, which removes nothing. The modules are imported late, so that a caller of this file's other
 * names does not load ticket mode.
 */
export async function ticketHoldFrom(env: Record<string, string | undefined> = process.env): Promise<{ hold: TicketHold; notice: string | null; }> {
  const read = await ticketSettingsIn(env);
  if ("unreadable" in read) return { hold: () => null, notice: `ticket worktrees: not held (ticket settings unreadable: ${read.unreadable})` };
  const { isLive, SETTLED } = await import("./ticket-mode/queue/queue-entries-and-outcomes.ts");
  const { queueFileOf } = await import("./install/instance-queue.ts");
  const { settings } = read;
  return { hold: ticketWorktreeHold({ worktreeRoot: settings.worktreeRoot, queuePath: queueFileOf(settings), settled: SETTLED, isLive }), notice: null };
}

/** The ticket settings of the host file `env` names, or the first line of why they cannot be read. */
async function ticketSettingsIn(env: Record<string, string | undefined>) {
  const { readTicketSettings } = await import("./ticket-mode/settings.ts");
  try {
    return { settings: readTicketSettings(env) };
  } catch (error) {
    return { unreadable: String((error as Error).message).split("\n")[0] };
  }
}

/**
 * #1167: whether `prune.holdOpenPr` is ON in the canary state. Read in `main()` and nowhere else. An absent state file is the
 * empty state (flag OFF); an unreadable one is OFF too, with a line saying so. `dir` is for tests.
 * A host with no declaration reads the flag OFF rather than stopping the prune.
 * @param [dir]
 */
export async function openPrHoldOn(dir?: string): Promise<boolean> {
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
 *
 * @param text the canary state file's text, or null when it is absent
 * @param name the flag to read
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
import { refuseUnknownFlags } from "./lib/cli-flags.ts";
if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) {
  main();
}
