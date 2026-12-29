// @ts-check
/**
 * Every figure in the board report is read from GitHub or git, never copied from a message, because a report assembled from messages is a report of claims. REPO stays exported from this path because five other modules import it here. claim-labels.ts is a leaf module with no imports of its own, which keeps this file out of an import cycle. The gate predicates live in board-gates.ts, a module with no process in it, so a test of the selection runs without this file.
 */
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import type { IssueNode } from "../board-data/issue-listing.types.ts";
import { changedFiles } from "../lib/changed-files.ts";
import { sandboxGitEnvironment } from "../lib/git-environment.ts";
import { presentFields } from "../lib/received.ts";
import { OUT_OF_RELEASE_LABEL } from "../project/project-vocabulary.ts";
import { everyItemShaped } from "../trace/shaped.ts";
import type { DatedPull, GhRun, IssuesDependencies, LabelledRow, ListingDependencies, MergedPull, Milestone, MilestonedRow, PullRow, TouchingPull } from "./board-data.types.ts";
export {OUT_OF_RELEASE_LABEL} from "../project/project-vocabulary.ts";
import path from "node:path";

import { REPO } from "../project/project-identity.ts";
export {REPO} from "../project/project-identity.ts";
import { issueRow, walkedTotalOf } from "../board-data/issue-listing.ts";
import { HOURS_MS, reported } from "../board-data/recorded-entries.ts";
import { READY_LABEL } from "../claims/claim-labels.ts";
import { foundByChairman } from "../decisions/found-by-chairman.ts";
import { assertNoLeakInArgv } from "../lib/leak-patterns.ts";
import { rows } from "../plugins/rows.ts";
import { HOME_CHECKOUT } from "../project/project-config.ts";
import { asListJson, readRowsSince, sincePageSize } from "../ticket-port/rows-since.ts";
export { realPageCaptureAge } from "../board-data/capture-age-reading.ts";
export { achievementsWhoseWorldMoved, HOURS_MS, reported, REPORTED_KINDS } from "../board-data/recorded-entries.ts";
export { gateVerdicts, isConformanceGate, latestVerdictGate, worstVerdict } from "./board-gates.ts";


export const MILESTONE = "v0.1.0 — first publish";
export const ROOT = HOME_CHECKOUT;
export const MINUTE_MS = 60_000;
export const MEDIAN = 0.5;
export const P90 = 0.9;

/**
 * The report's own file and the folder of its sections are the tool's location, not the project's, and the list is a pathspec relative to ROOT.
 * Derived from import.meta.url rather than spelled, so it follows the files when they move. Installed beside
 * the project they are outside ROOT, so the list omits them: git refuses a pathspec outside the repository.
 */
const REPORT_SOURCES = ["./board-report.ts", "../board-report"].map((source) => path.relative(ROOT, fileURLToPath(new URL(source, import.meta.url))));
export const READ_SET_PATHS = ["docs/board/reported", ...REPORT_SOURCES.filter((source) => !source.startsWith(".."))];

/** A row that is not work: a container, or a process row. Left out of the count, and the document prints the exclusion.
 *
 * Counting such a row would inflate the total for ever, since it never closes and can never be worked.
 * A count that silently drops rows cannot be checked, so the exclusion is printed beside the figure.
 */
export const META_LABEL = "meta";



/** Real work, deliberately not in this release. Carried INSTEAD of a milestone, never alongside one.
 *
 * Every open row carries a milestone or this label, and a row with neither is a tracker defect that
 * `unclassified()` reports. The footnote beside the total names how many rows are in this state, so the
 * two figures reconcile by construction rather than by a reader working it out.
 *
 * @param list the rows to test, as issues() returns them
 */
export function outOfRelease<Row extends LabelledRow>(list: Row[]) {
  return list.filter((i) => labelsOf(i).includes(OUT_OF_RELEASE_LABEL));
}

/** Open rows carrying NEITHER a milestone nor `out-of-release`, the state the rule forbids.
 *
 * They are reported rather than absorbed: such a row counts in the total and in no milestone figure, so
 * tolerating it would rebuild the disagreement this pair of functions exists to end.
 * @param list the open rows to test
 */
export function unclassified<Row extends MilestonedRow>(list: Row[]) {
  return list.filter((i) => !i.milestone && !labelsOf(i).includes(OUT_OF_RELEASE_LABEL));
}

function labelsOf(i: LabelledRow) {
  return i.labelNames ?? i.labels?.map((label) => label.name) ?? [];
}

/**
 * The rows that are PICKABLE: ready, and not yet claimed by anyone.
 *
 * The work gate needs the same question to decide whether an idle engineer has anything to be woken for,
 * and two copies could disagree about whether the organisation has work. The label comes from
 * claim-labels.ts, so a rename follows by construction. labelsOf reads both payload shapes, because the
 * rows here come from a query that returns labels[].name.
 *
 * @param list the rows to filter, as issues() returns them
 */
export function readyRows<Row extends LabelledRow>(list: Row[]) {
  return list.filter((i) => labelsOf(i).includes(READY_LABEL));
}


export function daysUntil(iso: string) {
  return Math.ceil((Date.parse(iso) - Date.now()) / (24 * HOURS_MS));
}

/** A window of more rows than this is refused rather than read as whole, because a partial listing read as the whole is worse than a refusal.
 *
 * It must stay a whole number of pages, since the connection reads pages of sincePageSize().
 */
export const PR_WINDOW_LIMIT = 500;

/** The live entry board-report calls for each edition. It reads GitHub through gh, so no test may call it.
 *
 * @param since the window's start, as an ISO date/time
 */
export function conflictMetrics(since: string) {
  return composeConflictMetrics(since, { run: gh });
}

/**
 * The four conflict-metric figures in one call, with the listings handed in as `run`. A test hands in recorded
 * listings, so the whole composition runs without reaching GitHub.
 *
 * Every figure states the window it was read over, since two correct counts over different windows read as a
 * disagreement. The conflict count keeps "could not tell" apart from "did not need to reconcile", so an
 * uninspectable PR is never folded into a clean zero. The method field states the reads and git commands used,
 * because a count nobody can recompute is an opinion.
 *
 * @param since the window's start, as an ISO date/time
 * @param deps the listing reader
 * @param deps.run the gh listing, required: a defaulted one would be a live gh call from a test suite
 */
export function composeConflictMetrics(since: string, { run }: ListingDependencies = {}) {
  return {
    since,
    method: CONFLICT_METRIC_METHOD,
    ...figuresOf(readPullsOf(since, run)),
  };
}

const CONFLICT_METRIC_METHOD = "opened/merged/closed via the `pullRequests` connection read newest-first by createdAt (opened) or updatedAt (merged, "
  + "closed) back to <since>, each kept by its own createdAt/mergedAt/closedAt >= <since>, deduped by PR number for the hotspot table; lifetime is mergedAt-createdAt in "
  + "minutes over PRs merged in the window; the conflict signal walks each merged PR's own merge "
  + "commit (`git show --format=%P`, `git merge-base`, `git log --merges base..branchTip`) for a merge "
  + "commit inside its own branch history -- a proxy for 'needed to reconcile with a diverged main', "
  + "never a textual-conflict proof, since GitHub's mergeable/mergeStateStatus is a live snapshot and "
  + "reports UNKNOWN for anything already merged or closed.";

function readPullsOf(since: string, run: GhRun | undefined) {
  return { opened: prsOpened(since, { run }), merged: prsMerged(since, { run }), closedUnmerged: prsClosedUnmerged(since, { run }) };
}

function figuresOf(pulls: ReturnType<typeof readPullsOf>) {
  const { opened, merged, closedUnmerged } = pulls;
  return {
    opened: opened.length,
    merged: merged.length,
    closedUnmerged: closedUnmerged.length,
    lifetimeMinutes: lifetimeFiguresOf(merged),
    reconciliation: reconciliationFiguresOf(merged),
    hotspotFiles: hotspotFiles(distinctPullsOf(opened, merged, closedUnmerged)),
  };
}

function lifetimeFiguresOf(merged: ReturnType<typeof prsMerged>) {
  const lifetimeMinutes = mergeLifetimeMinutes(merged);
  return { count: lifetimeMinutes.length, medianMinutes: percentile(lifetimeMinutes, MEDIAN), p90Minutes: percentile(lifetimeMinutes, P90) };
}

function reconciliationFiguresOf(merged: ReturnType<typeof prsMerged>) {
  const reconciliation = merged.map((pr) => mergedPRNeededReconciliation(pr));
  return { neededReconciliation: reconciliation.filter((r) => r === true).length, of: merged.length, unresolvable: reconciliation.filter((r) => r === null).length };
}

function distinctPullsOf(...lists: ReturnType<typeof prsMerged>[]) {
  return new Map(lists.flat().map((pr) => [pr.number, pr])).values().toArray();
}


/**
 * PRs opened in the window, by `createdAt`.
 *
 * @param since the window's start, as an ISO date/time
 * @param deps the listing reader
 * @param deps.run the gh listing, handed in
 */
export function prsOpened(since: string, { run }: ListingDependencies = {}) { return prsBy("created", since, run); }

/**
 * A connection is read rather than a GitHub search, because a connection cannot filter by merged or closed. The
 * window is read by createdAt (for created) or updatedAt (the others), and each row is kept by its own time.
 * `closed` reads the CLOSED state alone, since GitHub's closed filter also returns merged pull requests.
 *
 * @param qualifier which list to read: created, merged or closed
 * @param since the window's start, as an ISO date/time
 * @param run the gh call, required: a defaulted one would be a live gh call from a test suite
 */
function prsBy(qualifier: "created" | "merged" | "closed", since: string, run: GhRun | undefined): PullRow[] {
  refuseWithoutRun(qualifier, run);
  const select = "number title createdAt mergedAt closedAt mergeCommit{oid} files(first:100){nodes{path additions deletions}}";
  const states = { created: ["OPEN", "CLOSED", "MERGED"], merged: ["MERGED"], closed: ["CLOSED"] } as const;
  const field = { created: "createdAt", merged: "mergedAt", closed: "closedAt" } as const;
  const from = Date.parse(since);
  const read = readRowsSince({ run, ask: { kind: "pullRequests", states: states[qualifier], repo: REPO, select, since,
    orderBy: qualifier === "created" ? "CREATED_AT" : "UPDATED_AT", maxPages: PR_WINDOW_LIMIT / sincePageSize() } });
  const listed = everyItemShaped<PullRow>(read, `the ${qualifier} pull requests of ${REPO}`).map((row) => presentFields<PullRow>(asListJson(row)));
  return listed.filter((pr) => Date.parse(pr[field[qualifier]] ?? "") >= from);
}

function refuseWithoutRun(qualifier: "created" | "merged" | "closed", run: GhRun | undefined): asserts run is GhRun {
  if (typeof run !== "function") {
    throw new TypeError(`board-data: prsBy("${qualifier}") needs a run -- it is required, because a defaulted one is `
      + "a live `gh` call (#1407: conflict-metrics.test.ts reached it on every local run).");
  }
}

/**
 * PRs merged in the window, by `mergedAt`.
 *
 * @param since the window's start, as an ISO date/time
 * @param deps the listing reader
 * @param deps.run the gh listing, handed in
 */
export function prsMerged(since: string, { run }: ListingDependencies = {}) { return prsBy("merged", since, run); }

/**
 * PRs closed without merging in the window. `closed` also returns merged PRs, since GitHub sets closedAt on a
 * merge too, so this keeps only the ones a merge date does not explain.
 *
 * @param since the window's start, as an ISO date/time
 * @param deps the listing reader
 * @param deps.run the gh listing, handed in
 */
export function prsClosedUnmerged(since: string, { run }: ListingDependencies = {}) {
  return prsBy("closed", since, run).filter((pr) => !pr.mergedAt);
}

/**
 * @param sortedAscending the values, smallest first
 * @param fraction the share from 0 to 1, for example 0.9 for the 90th percentile
 */
function percentile(sortedAscending: number[], fraction: number): number | null {
  if (sortedAscending.length === 0) return null;
  const index = Math.min(sortedAscending.length - 1, Math.max(0, Math.ceil(fraction * sortedAscending.length) - 1));
  return sortedAscending[index];
}

/** Minutes from open to merge, one per PR that carries both timestamps, ascending.
 *
 * @param mergedPRs the merged pull requests
 */
export function mergeLifetimeMinutes(mergedPRs: DatedPull[]) {
  return mergedPRs
    .filter((pr) => pr.createdAt && pr.mergedAt)
    .map((pr) => (Date.parse(pr.mergedAt ?? "") - Date.parse(pr.createdAt ?? "")) / MINUTE_MS)
    .toSorted((a, b) => a - b);
}

/** The five (or `limit`) files touched by the most distinct PRs. A PR touching a file five times still counts
 * once, because the hazard measured is how many authors converged on a file, not how much it changed.
 *
 * @param prs the pull requests, each with its changed files
 * @param limit how many files to return, five by default
 */
export function hotspotFiles(prs: TouchingPull[], limit: number = 5) {
  const touchedBy: Map<string, Set<number>> = new Map();
  for (const pr of prs) {
    const files = pr.files ?? [];
    for (const file of files) recordTouch(touchedBy, file.path, pr.number);
  }
  return [...touchedBy]
    .map(([path, prNumbers]) => ({ path, prCount: prNumbers.size }))
    .toSorted((a, b) => b.prCount - a.prCount || a.path.localeCompare(b.path))
    .slice(0, limit);
}

function recordTouch(touchedBy: Map<string, Set<number>>, filePath: string, prNumber: number): void {
  const set = touchedBy.get(filePath) ?? new Set();
  set.add(prNumber);
  touchedBy.set(filePath, set);
}

/**
 * Whether a merged PR's own branch history holds a merge commit bringing main in before it finished. GitHub keeps
 * no record of a merged PR's conflicts, so this structural signal is the only durable one, and a routine sync
 * produces the same shape as a conflict's resolution. It therefore answers "needed to reconcile", never "had a
 * textual conflict".
 *
 * It is null, never false, when the merge commit cannot be inspected, since folding that into no conflict would
 * print a clean zero. A squash or rebase merge has one parent and nothing to compare.
 *
 * @param pr the merged pull request, with its merge commit
 * @param pr.number the pull request's number
 * @param pr.mergeCommit the merge commit, when GitHub reports one
 * @param pr.mergeCommit.oid the merge commit's id
 */
export function mergedPRNeededReconciliation(pr: MergedPull): boolean | null {
  const sha = pr.mergeCommit?.oid;
  if (!sha) return null;
  const parents = parentsOf(sha);
  if (parents === null) return null;
  if (parents.length !== 2) return false;
  const [previousMain, branchHead] = parents;
  return mergesBetween(previousMain, branchHead);
}

function parentsOf(sha: string): string[] | null {
  try {
    return git(["show", "--no-patch", "--format=%P", sha]).split(/\s+/).filter(Boolean);
  } catch {
    return null;
  }
}

function mergesBetween(previousMain: string, branchHead: string): boolean | null {
  try {
    return isMergedInto(git(["merge-base", previousMain, branchHead]), branchHead);
  } catch {
    return null;
  }
}

function isMergedInto(base: string, branchHead: string): boolean {
  const merges = git(["log", "--merges", "--format=%H", `${base}..${branchHead}`]);
  return merges.trim().length > 0;
}

/**
 * A leaked GIT_DIR from a hook makes git read another repository, and this report reads only local branches and
 * push state, so it would be confidently wrong. Every spawn therefore scrubs the GIT_* variables.
 *
 * @param arguments_ the git arguments
 */
export function git(arguments_: string[]) {
  return execFileSync("git", arguments_,
    { encoding: "utf8", cwd: ROOT, env: sandboxGitEnvironment(), maxBuffer: 32 * 1024 * 1024 }).trim();
}

/**
 * Runs the code host's CLI in the repository root with the git variables taken off. The leak check sits in the
 * spawn helper, so every consumer of gh is covered. Every call passes --repo, so gh does not resolve from git
 * remotes; the variables are scrubbed anyway, because gh shells git internally and the defence should not depend
 * on knowing which subprocess reads which variable.
 *
 * @param arguments_ the gh arguments
 */
export function gh(arguments_: string[]) {
  return rows().runnerWith({ cwd: ROOT, withoutGitEnv: true, maxBuffer: 32 * 1024 * 1024, guard: (argv) => assertNoLeakInArgv(rows().command, [...argv]) })(arguments_);
}

/** Refuses to publish anything assembled from a read set that is not origin/main's, and says so in the log: a
 * wrong number is worse than a missing edition.
 *
 * Only the read set is checked, not the whole tree, because this checkout is shared and a guard that fires on a
 * peer's unrelated edit would be disabled within a day. Both checks are against main rather than HEAD, because the
 * scheduled job runs from whatever branch the checkout sits on.
 *
 * The diff uses --no-renames so a moved read-set file is seen, and it compares origin/main, because local main in
 * a shared checkout can be a thousand commits stale.
 *
 * @returns the reason, or null when it is safe
 */
export function readSetIsNotMain() {
  const uncommitted = git(["status", "--porcelain", "--", ...READ_SET_PATHS]);
  const offMain = changedFiles(["origin/main"], { repoRoot: ROOT, pathspec: [...READ_SET_PATHS] }).join("\n");
  if (!uncommitted && !offMain) return null;
  const lines = [];
  if (uncommitted) lines.push(`uncommitted changes:\n${uncommitted}`);
  if (offMain) lines.push(`differs from \`main\` (this checkout is on `
    + `\`${git(["rev-parse", "--abbrev-ref", "HEAD"])}\`):\n${offMain}`);
  return lines.join("\n");
}

/** Everything both outputs need, read once. issues() throws rather than return a partial listing, so a refused read
 * aborts the document: none prints 0.
 *
 * @param since the window's start, as an ISO date/time
 */
export function collect(since: string) {
  const all = issues();
  return {
    since,
    all,
    open: countable(all.filter((i) => i.state === "OPEN")),
    closed: closedSince(all, since),
    ...trackerFacts(since),
    foundByChairman: foundByChairman(all, new Date()),
    ...reported(),
  };
}

function closedSince(all: ReturnType<typeof issues>, since: string) {
  return all.filter((i) => i.state === "CLOSED" && i.closedAt
    && Date.parse(i.closedAt) >= Date.parse(since));
}

const listedMilestones = () => rows().allMilestonesOf({ repo: REPO, run: gh }).map((answered: unknown) => presentFields<Milestone>(answered));

function trackerFacts(since: string) {
  const milestones = listedMilestones();
  const release = milestone();
  return {
    milestones,
    release,
    ...mergeState(since),
    strays: misAuthored(since),
  };
}

export function milestone(): Milestone | null {
  const all = listedMilestones();
  return all.find((m) => m.title === MILESTONE) ?? null;
}

/**
 * The rows the document counts. issues() stays complete, since a meta row still needs its state resolved.
 *
 * @param list the rows to filter
 */
export function countable<Row extends LabelledRow>(list: Row[]) {
  return list.filter((i) => !labelsOf(i).includes(META_LABEL));
}

/** Every issue in the repository, open and closed, or a thrown refusal that names why it could not prove the listing complete.
 *
 * gh issue list cannot page, so the rows are walked by cursor and counted against the tracker's own totalCount. A
 * higher limit only moves the cliff, and a short listing is refused, never read as whole.
 *
 * @param deps the reads
 * @param deps.run the gh call, which a test hands in as recorded pages
 * @param deps.repo the tracker asked, owner/name, which defaults to the home tracker
 */
export function issues({ run = gh, repo: repository = REPO }: IssuesDependencies = {}) {
  const nodes: IssueNode[] = [];
  const totalCount = walkedTotalOf({ run, repo: repository, nodes });
  const numbers = new Set(nodes.map((n) => n.number));
  if (nodes.length !== totalCount || numbers.size !== nodes.length) {
    throw new Error(`board-data: the issue listing holds ${nodes.length} rows (${numbers.size} distinct) against the `
      + `${totalCount} the tracker reports, so it could not be proved complete and this document would report on `
      + "part of the tracker. Re-run; do not read a partial listing as the whole.");
  }
  return nodes.map(issueRow);
}

/**
 * Commits whose author is not the repository owner, printed as a known defect so the board reads them as one
 * rather than discovering them.
 *
 * @param since the window's start, as an ISO date/time
 */
export function misAuthored(since: string) {
  const log = git(["log", "main", `--since=${since}`, "--format=%h\t%ae"]);
  if (!log) return [];
  return log.split("\n").map((line) => line.split("\t"))
    .filter(([, email]) => !email.endsWith("@users.noreply.github.com") && email !== "")
    .map(([sha, email]) => ({ sha, email }));
}

/**
 * Merges are counted from local main, with the push state beside them, because a held push leaves origin/main
 * flat while work merges locally, and a flat origin/main looks the same from GitHub.
 *
 * A missing origin/main is reported as unknown, not zero, because "nothing is waiting to push" and "we could not
 * ask" must never print the same line.
 *
 * @param since the window's start, as an ISO date/time
 */
export function mergeState(since: string) {
  const log = git(["log", "main", "--merges", `--since=${since}`, "--format=%h\t%aI\t%s"]);
  return { merges: mergesIn(log), unpushed: unpushedCount() };
}

function mergesIn(log: string) {
  return log ? log.split("\n").map((line: string) => {
    const [sha, at, ...rest] = line.split("\t");
    return { sha, at, subject: rest.join("\t") };
  }) : [];
}

function unpushedCount(): number | null {
  try {
    return Number(git(["rev-list", "--count", "origin/main..main"]));
  } catch {
    return null;
  }
}
