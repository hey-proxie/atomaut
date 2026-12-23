// @ts-check
/**
 * Every figure in the board report is read from GitHub or git, never copied from a message, because a report assembled from messages is a report of claims. REPO stays exported from this path because five other modules import it here. claim-labels.ts is a leaf module with no imports of its own, which keeps this file out of an import cycle. The gate predicates live in board-gates.ts, a module with no process in it, so a test of the selection runs without this file.
 */
import { execFileSync } from "node:child_process";
import { sandboxGitEnv } from "./lib/git-env.ts";
import { changedFiles } from "./lib/changed-files.ts";
import { readFileSync, existsSync, readdirSync} from "node:fs";
import { fileURLToPath } from "node:url";
import { OUT_OF_RELEASE_LABEL } from "./project-vocabulary.ts";
import path from "node:path";
import { REPO } from "./project-identity.ts";
import { HOME_CHECKOUT } from "./project-config.ts";
import { READY_LABEL } from "./claims/claim-labels.ts";
import { asListJson, readRowsSince, sincePageSize } from "./ticket-port/rows-since.ts";
import { latestVerdictGate } from "./board-gates.ts";
import { assertNoLeakInArgv } from "./lib/leak-patterns.ts";
import { rows } from "./plugins/rows.ts";
import { foundByChairman } from "./found-by-chairman.ts";
export { gateVerdicts, isConformanceGate, latestVerdictGate, worstVerdict } from "./board-gates.ts";

export { REPO };
export const MILESTONE = "v0.1.0 — first publish";
export const ROOT = HOME_CHECKOUT;
export const HOURS_MS = 3600_000;
export const MINUTE_MS = 60_000;
export const MEDIAN = 0.5;
export const P90 = 0.9;

/**
 * The report's own file is the tool's location, not the project's, and the list is a pathspec relative to ROOT.
 * Derived from import.meta.url rather than spelled, so it follows the file when the file moves. Installed beside
 * the project the file is outside ROOT, so the list omits it: git refuses a pathspec outside the repository.
 */
const REPORT_SOURCE = path.relative(ROOT, fileURLToPath(new URL("./board-report.ts", import.meta.url)));
export const READ_SET = ["docs/board/reported", ...(REPORT_SOURCE.startsWith("..") ? [] : [REPORT_SOURCE])];

/**
 * A backstop against a cursor that never ends, not a cap on the tracker: 500 pages is 50,000 issues.
 */
const MAX_ISSUE_PAGES = 500;

/** A row that is not work: a container, or a process row. Left out of the count, and the document prints the exclusion.
 *
 * Counting such a row would inflate the total for ever, since it never closes and can never be worked.
 * A count that silently drops rows cannot be checked, so the exclusion is printed beside the figure.
 */
export const META_LABEL = "meta";

export { OUT_OF_RELEASE_LABEL };

/** Real work, deliberately not in this release. Carried INSTEAD of a milestone, never alongside one.
 *
 * Every open row carries a milestone or this label, and a row with neither is a tracker defect that
 * `unclassified()` reports. The footnote beside the total names how many rows are in this state, so the
 * two figures reconcile by construction rather than by a reader working it out.
 *
 * @param list the rows to test, as issues() returns them
 */
export function outOfRelease(list: any[]) {
  return list.filter((i: any) => labelsOf(i).includes(OUT_OF_RELEASE_LABEL));
}

/** Open rows carrying NEITHER a milestone nor `out-of-release`, the state the rule forbids.
 *
 * They are reported rather than absorbed: such a row counts in the total and in no milestone figure, so
 * tolerating it would rebuild the disagreement this pair of functions exists to end.
 * @param list the open rows to test
 */
export function unclassified(list: any[]) {
  return list.filter((i: any) => !i.milestone && !labelsOf(i).includes(OUT_OF_RELEASE_LABEL));
}

function labelsOf(i: any) {
  return i.labelNames ?? i.labels?.map((label: any) => label.name) ?? [];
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
export function readyRows(list: any[]) {
  return list.filter((i) => labelsOf(i).includes(READY_LABEL));
}

/** The directory of recorded numbers, with one file per entry rather than one shared JSON file.
 *
 * Concurrent recorders that agree still conflicted textually in git, so each entry is its own file. Entries
 * are named by their own identity, never by position, because inserting one entry would re-label every
 * entry after it.
 */
const REPORTED_DIR = "docs/board/reported";

/** The subdirectories that hold entries, declared once and exported, so that a new kind is added in one place.
 */
export const REPORTED_KINDS = ["gates", "achievements"];


/**
 * The capture age a real-page gate printed, read from its own output rather than retyped, because a second
 * computation of the same spread is the fact-stated-twice defect.
 *
 * The gate states its spread only when it is wide enough to warn, so when that line is absent this falls back
 * to the timestamps the gate always prints, and the page says which of the two it is. Without the fallback a
 * narrowed spread would vanish from the page and read as a withdrawn figure.
 *
 * @param gateOutput the gate's verbatim output, or undefined when it has none
 * @returns the gate's own spread sentence, or null when it printed none (not a real-page
 *   result, or an older recording taken before the gate stated its spread)
 */
export function realPageCaptureAge(gateOutput: string | undefined): string | null {
  if (!gateOutput) return null;
  const spread = gateOutput.match(/\*{0,3}\s*\d+\s*hour\(s\)\s*between the oldest and newest[^\n]*/i);
  if (spread) return spread[0].replace(/^\*+\s*/, "").trim();
  return computedCaptureSpread(gateOutput);
}

/** The spread computed from the per-role capture ranges the gate always prints, or null if it printed none.
 *
 * @param gateOutput the gate's verbatim output
 */
function computedCaptureSpread(gateOutput: string | undefined) {
  const stamps = [...String(gateOutput).matchAll(/(\d{4}-\d{2}-\d{2}T[\d:.]+Z)/g)].map((m) => Date.parse(m[1]));
  const usable = stamps.filter((t) => Number.isFinite(t));
  if (usable.length < 2) return null;
  const ms = Math.max(...usable) - Math.min(...usable);
  const hours = Math.floor(ms / 3_600_000);
  const minutes = Math.round((ms % 3_600_000) / 60_000);
  return `${hours} hour(s) ${minutes} minute(s) between the oldest and newest capture, computed from the `
    + "timestamps the gate printed — it states a spread itself only when wide enough to warn about";
}

/**
 * Asks whether the world moved under an authored achievement, the one section of the board that no gate
 * computes and so the one nothing re-checks. It does not judge the claim, which cannot be judged; it asks only
 * whether an issue the entry cites closed after the entry was last affirmed.
 *
 * A closed issue is the normal end of a finished achievement, so a closed reference alone is no finding.
 * `affirmed` is a field that carries why the claim still stands, not a boolean, so the guard cannot be cleared
 * without a reason. An issue the listing did not carry is unknown, not open, and gets its own finding, because
 * reporting it as closed would refuse an edition over a paging limit.
 *
 * @param input the achievements to check, and the state of the issues they cite
 * @param input.achievements the authored entries, each with its issue, its `at` time and its claim
 * @param input.issueState each cited issue's state and closing time, keyed by issue number
 * @param input.now the time to judge an entry's age against, in milliseconds
 * @param input.staleAfterHours how old an entry may be before it is refused
 */
export function achievementsWhoseWorldMoved({ achievements, issueState, now = Date.now(),
  staleAfterHours = 24 }: {
        achievements: any[]; issueState: Record<string, { state: string; closedAt?: string | null; }>;
        now?: number; staleAfterHours?: number;
    }): { index: number; claim: string; why: string; }[] {
  const findings: { index: number; claim: string; why: string; }[] = [];
  achievements.forEach((entry, index) => {
    const claim = String(entry.boardClaim ?? entry.claim ?? "(no claim text)").slice(0, 90);
    const affirmed = typeof entry.affirmed === "string" && entry.affirmed.trim().length > 20;
    const state = issueState[String(entry.issue)];
    const isClosedAfterAffirmed = (): boolean => state?.state === "CLOSED" && !affirmed
      && Date.parse(entry.at) < Date.parse(state.closedAt ?? "");
    if (entry.issue !== undefined && state === undefined) {
      findings.push({ index, claim,
        why: `cites issue #${entry.issue}, which the issue listing did not carry -- so whether it is `
          + "still open COULD NOT BE ASKED. Widen the listing or check by hand; do not assume." });
    } else if (isClosedAfterAffirmed()) {
      findings.push({ index, claim,
        why: `cites issue #${entry.issue}, which closed at ${state.closedAt} -- AFTER this entry was last `
          + `affirmed (${entry.at}). The claim may still be true, and a closed issue is the normal end of `
          + "a finished achievement: this does not judge either. What it says is that the world moved "
          + "under the sentence and nobody has looked since. Re-affirm it by updating `at`, or add an "
          + "`affirmed` field saying why it still stands, or retire the entry." });
    }
    const ageHours = (now - Date.parse(entry.at)) / HOURS_MS;
    if (Number.isFinite(ageHours) && ageHours > staleAfterHours && !affirmed) {
      findings.push({ index, claim,
        why: `was reported ${ageHours.toFixed(0)}h ago, past the ${staleAfterHours}h freshness this file `
          + "already declares for a gate result. Same rule, same reason: a number nobody has re-read is "
          + "not a current one." });
    }
  });
  return findings;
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
export function composeConflictMetrics(since: string, { run }: { run?: (args: string[]) => string; } = {}) {
  const opened = prsOpened(since, { run });
  const merged = prsMerged(since, { run });
  const closedUnmerged = prsClosedUnmerged(since, { run });
  const lifetimeMinutes = mergeLifetimeMinutes(merged);
  const reconciliation = merged.map((pr) => mergedPRNeededReconciliation(pr));
  const population = new Map([...opened, ...merged, ...closedUnmerged]
    .map((pr: any) => [pr.number, pr]));
  return {
    since,
    method: "opened/merged/closed via the `pullRequests` connection read newest-first by createdAt (opened) or updatedAt (merged, "
      + "closed) back to <since>, each kept by its own createdAt/mergedAt/closedAt >= <since>, deduped by PR number for the hotspot table; lifetime is mergedAt-createdAt in "
      + "minutes over PRs merged in the window; the conflict signal walks each merged PR's own merge "
      + "commit (`git show --format=%P`, `git merge-base`, `git log --merges base..branchTip`) for a merge "
      + "commit inside its own branch history -- a proxy for 'needed to reconcile with a diverged main', "
      + "never a textual-conflict proof, since GitHub's mergeable/mergeStateStatus is a live snapshot and "
      + "reports UNKNOWN for anything already merged or closed.",
    opened: opened.length,
    merged: merged.length,
    closedUnmerged: closedUnmerged.length,
    lifetimeMinutes: { count: lifetimeMinutes.length, medianMinutes: percentile(lifetimeMinutes, MEDIAN),
      p90Minutes: percentile(lifetimeMinutes, P90) },
    reconciliation: { neededReconciliation: reconciliation.filter((r) => r === true).length,
      of: merged.length, unresolvable: reconciliation.filter((r) => r === null).length },
    hotspotFiles: hotspotFiles([...population.values()]),
  };
}

/**
 * PRs opened in the window, by `createdAt`.
 *
 * @param since the window's start, as an ISO date/time
 * @param deps the listing reader
 * @param deps.run the gh listing, handed in
 */
export function prsOpened(since: string, { run }: { run?: (args: string[]) => string; } = {}) { return prsBy("created", since, run); }

/**
 * A connection is read rather than a GitHub search, because a connection cannot filter by merged or closed. The
 * window is read by createdAt (for created) or updatedAt (the others), and each row is kept by its own time.
 * `closed` reads the CLOSED state alone, since GitHub's closed filter also returns merged pull requests.
 *
 * @param qualifier which list to read: created, merged or closed
 * @param since the window's start, as an ISO date/time
 * @param run the gh call, required: a defaulted one would be a live gh call from a test suite
 */
function prsBy(qualifier: "created" | "merged" | "closed", since: string, run: ((args: string[]) => string) | undefined): any[] {
  if (typeof run !== "function") {
    throw new Error(`board-data: prsBy("${qualifier}") needs a run -- it is required, because a defaulted one is `
      + "a live `gh` call (#1407: conflict-metrics.test.ts reached it on every local run).");
  }
  const select = "number title createdAt mergedAt closedAt mergeCommit{oid} files(first:100){nodes{path additions deletions}}";
  const states = { created: ["OPEN", "CLOSED", "MERGED"], merged: ["MERGED"], closed: ["CLOSED"] } as const;
  const field = { created: "createdAt", merged: "mergedAt", closed: "closedAt" } as const;
  const from = Date.parse(since);
  return readRowsSince({ run, ask: { kind: "pullRequests", states: states[qualifier], repo: REPO, select, since,
    orderBy: qualifier === "created" ? "CREATED_AT" : "UPDATED_AT", maxPages: PR_WINDOW_LIMIT / sincePageSize() } })
    .filter((pr) => Date.parse(pr[field[qualifier]]) >= from).map(asListJson);
}

/**
 * PRs merged in the window, by `mergedAt`.
 *
 * @param since the window's start, as an ISO date/time
 * @param deps the listing reader
 * @param deps.run the gh listing, handed in
 */
export function prsMerged(since: string, { run }: { run?: (args: string[]) => string; } = {}) { return prsBy("merged", since, run); }

/**
 * PRs closed without merging in the window. `closed` also returns merged PRs, since GitHub sets closedAt on a
 * merge too, so this keeps only the ones a merge date does not explain.
 *
 * @param since the window's start, as an ISO date/time
 * @param deps the listing reader
 * @param deps.run the gh listing, handed in
 */
export function prsClosedUnmerged(since: string, { run }: { run?: (args: string[]) => string; } = {}) {
  return prsBy("closed", since, run).filter((pr: any) => !pr.mergedAt);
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
export function mergeLifetimeMinutes(mergedPRs: any[]) {
  return mergedPRs
    .filter((pr) => pr.createdAt && pr.mergedAt)
    .map((pr) => (Date.parse(pr.mergedAt) - Date.parse(pr.createdAt)) / MINUTE_MS)
    .sort((a, b) => a - b);
}

/** The five (or `limit`) files touched by the most distinct PRs. A PR touching a file five times still counts
 * once, because the hazard measured is how many authors converged on a file, not how much it changed.
 *
 * @param prs the pull requests, each with its changed files
 * @param limit how many files to return, five by default
 */
export function hotspotFiles(prs: any[], limit: number = 5) {
  const touchedBy: Map<string, Set<number>> = new Map();
  for (const pr of prs) {
    for (const file of pr.files ?? []) {
      const set = touchedBy.get(file.path) ?? new Set();
      set.add(pr.number);
      touchedBy.set(file.path, set);
    }
  }
  return [...touchedBy.entries()]
    .map(([path, prNumbers]) => ({ path, prCount: prNumbers.size }))
    .sort((a, b) => b.prCount - a.prCount || a.path.localeCompare(b.path))
    .slice(0, limit);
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
export function mergedPRNeededReconciliation(pr: { number: number; mergeCommit?: { oid?: string; }; }): boolean | null {
  const sha = pr.mergeCommit?.oid;
  if (!sha) return null;
  let parents: string[];
  try {
    parents = git(["show", "--no-patch", "--format=%P", sha]).split(/\s+/).filter(Boolean);
  } catch {
    return null;
  }
  if (parents.length !== 2) return false;
  const [previousMain, branchHead] = parents;
  try {
    const base = git(["merge-base", previousMain, branchHead]);
    const merges = git(["log", "--merges", "--format=%H", `${base}..${branchHead}`]);
    return merges.trim().length > 0;
  } catch {
    return null;
  }
}

/**
 * A leaked GIT_DIR from a hook makes git read another repository, and this report reads only local branches and
 * push state, so it would be confidently wrong. Every spawn therefore scrubs the GIT_* variables.
 *
 * @param args the git arguments
 */
export function git(args: string[]) {
  return execFileSync("git", args,
    { encoding: "utf8", cwd: ROOT, env: sandboxGitEnv(), maxBuffer: 32 * 1024 * 1024 }).trim();
}

/**
 * Runs the code host's CLI in the repository root with the git variables taken off. The leak check sits in the
 * spawn helper, so every consumer of gh is covered. Every call passes --repo, so gh does not resolve from git
 * remotes; the variables are scrubbed anyway, because gh shells git internally and the defence should not depend
 * on knowing which subprocess reads which variable.
 *
 * @param args the gh arguments
 */
export function gh(args: string[]) {
  return rows().runnerWith({ cwd: ROOT, withoutGitEnv: true, maxBuffer: 32 * 1024 * 1024, guard: (argv) => assertNoLeakInArgv(rows().command, [...argv]) })(args);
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
  const uncommitted = git(["status", "--porcelain", "--", ...READ_SET]);
  const offMain = changedFiles(["origin/main"], { repoRoot: ROOT, pathspec: [...READ_SET] }).join("\n");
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
  const open = countable(all.filter((i: any) => i.state === "OPEN"));
  return {
    since,
    all,
    open,
    closed: all.filter((i: any) => i.state === "CLOSED" && i.closedAt
      && Date.parse(i.closedAt) >= Date.parse(since)),
    milestones: rows().allMilestonesOf({ repo: REPO, run: gh }),
    release: milestone(),
    ...mergeState(since),
    strays: misAuthored(since),
    foundByChairman: foundByChairman(all, new Date()),
    ...reported(),
  };
}

/**
 * A gate result and the fleet-hours total cannot be read from GitHub or git, so they come from docs/board/reported/,
 * where the agent that ran the command records its verbatim output, who ran it and when.
 *
 * An entry that is absent or older than staleAfterHours is printed as "not reported since <date>", never omitted
 * and never estimated. Every gate is returned, not only the newest, because prose written from the newest alone
 * goes stale as soon as the next gate lands.
 */
export function reported() {
  const metaPath = path.join(ROOT, REPORTED_DIR, "meta.json");
  const raw = { ...(existsSync(metaPath) ? JSON.parse(readFileSync(metaPath, "utf8")) : {}),
    ...Object.fromEntries(REPORTED_KINDS.map((kind) => [kind, readEntries(kind)])) };
  const staleMs = (raw.staleAfterHours ?? 24) * HOURS_MS;
  const fresh = (entry: any) => Date.now() - Date.parse(entry.at) < staleMs;
  const gates = (raw.gates ?? []).filter((g: any) => g.at && Number.isFinite(Date.parse(g.at)));
  const latest = latestVerdictGate(gates);
  return { latestGate: latest, gateIsFresh: latest ? fresh(latest) : false, fleetHours: raw.fleetHours,
    gates, achievements: raw.achievements ?? [] };
}

/**
 * Ordered by an explicit sparse order key, never by filename or date, because the authored order is not
 * chronological and the document renders in it.
 *
 * The key is spaced by tens, so an entry inserted between two picks a value between them and re-labels nothing.
 *
 * @param kind the subdirectory of REPORTED_DIR to read
 */
function readEntries(kind: string) {
  const dir = path.join(ROOT, REPORTED_DIR, kind);
  if (!existsSync(dir)) return [];
  const entries = readdirSync(dir).filter((f) => f.endsWith(".json"))
    .map((f) => ({ file: f, body: JSON.parse(readFileSync(path.join(dir, f), "utf8")) }));
  return entries
    .sort((a, b) => (a.body.order ?? Infinity) - (b.body.order ?? Infinity)
      || a.file.localeCompare(b.file))
    .map((e) => e.body);
}

export function milestone() {
  const all = rows().allMilestonesOf({ repo: REPO, run: gh });
  return all.find((m: any) => m.title === MILESTONE) ?? null;
}

/**
 * The rows the document counts. issues() stays complete, since a meta row still needs its state resolved.
 *
 * @param list the rows to filter
 */
export function countable(list: any[]) {
  return list.filter((i) => !(i.labelNames ?? i.labels?.map((label: any) => label.name) ?? []).includes(META_LABEL));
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
export function issues({ run = gh, repo = REPO }: { run?: (args: string[]) => string; repo?: string; } = {}) {
  const nodes: any[] = [];
  let totalCount = 0;
  try {
    totalCount = walkIssuePages({ run, repo, nodes });
  } catch (cause) {
    throw new Error(`board-data: the issue listing failed after ${nodes.length} rows, so it could not be proved `
      + `complete and this document would report on part of the tracker: ${(cause as Error).message}`, { cause });
  }
  const numbers = new Set(nodes.map((n) => n.number));
  if (nodes.length !== totalCount || numbers.size !== nodes.length) {
    throw new Error(`board-data: the issue listing holds ${nodes.length} rows (${numbers.size} distinct) against the `
      + `${totalCount} the tracker reports, so it could not be proved complete and this document would report on `
      + "part of the tracker. Re-run; do not read a partial listing as the whole.");
  }
  return nodes.map(issueRow);
}

function walkIssuePages({ run, repo, nodes }: { run: (args: string[]) => string; repo: string; nodes: any[] }): number {
  let after: string | null = null; let totalCount = 0;
  for (let pageIndex = 0; pageIndex < MAX_ISSUE_PAGES; pageIndex++) {
    const page = issuePage(run, after, repo);
    totalCount = page.totalCount;
    nodes.push(...page.nodes);
    if (!page.pageInfo.hasNextPage) break;
    if (!page.pageInfo.endCursor || page.pageInfo.endCursor === after) throw new Error("the cursor did not advance");
    after = page.pageInfo.endCursor;
  }
  return totalCount;
}

/**
 * Reads one page of the issue listing and refuses a page of the wrong shape. An absent pageInfo must not read as
 * "this was the last page", so it is part of the shape.
 *
 * @param run the gh listing
 * @param after the cursor of the page before, or null for the first page
 * @param repo the tracker, as owner/name
 */
function issuePage(run: (args: string[]) => string, after: string | null, repo: string) {
  const body = rows().issuePageOf({ repo, after, run });
  const page = body?.data?.repository?.issues;
  const isMalformedPage = !page || !Array.isArray(page.nodes) || !Number.isInteger(page.totalCount)
    || typeof page.pageInfo?.hasNextPage !== "boolean";
  if (isMalformedPage) {
    throw new Error(`unexpected response shape: ${JSON.stringify(body).slice(0, 200)}`);
  }
  return page;
}

/**
 * One issue in the shape `gh issue list --json` returned, which is what every consumer reads.
 *
 * closedAt is null for an open issue, and every reader gates it on the state or takes `?? null`, so the two read the same.
 *
 * @param node one issue as the page query returned it
 */
function issueRow(node: any) {
  if (node.labels.totalCount > node.labels.nodes.length) {
    throw new Error(`#${node.number} carries ${node.labels.totalCount} labels and only ${node.labels.nodes.length} were read`);
  }
  const { labels, ...rest } = node;
  return { ...rest, labels: labels.nodes, labelNames: labels.nodes.map((label: any) => label.name) };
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
  const merges = log ? log.split("\n").map((line: string) => {
    const [sha, at, ...rest] = line.split("\t");
    return { sha, at, subject: rest.join("\t") };
  }) : [];
  let unpushed;
  try {
    unpushed = Number(git(["rev-list", "--count", "origin/main..main"]));
  } catch {
    unpushed = null;
  }
  return { merges, unpushed };
}
