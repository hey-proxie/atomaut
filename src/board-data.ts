// @ts-check
// THE DATA LAYER BOTH BOARD OUTPUTS READ, and the only place that talks to GitHub or git.
//
// Extracted from `board-report.ts` when the weekly board document was added, rather than letting the
// document grow its own copy of `mergeState`, `issues` and `reported`. A fact stated twice is this repo's
// most-repeated defect and the two copies would have drifted the first time a field moved -- the daily
// edition and the weekly PDF disagreeing about a merge count is exactly the failure the reports exist to
// prevent, arriving in the reports themselves.
//
// The rules below travel with the data and are not the caller's to relax.
//
// The rule this file exists to enforce, and the reason it is a script rather than a habit: a report
// assembled by hand from peer messages is a report of CLAIMS. This project's own record is a catalogue of
// correct values read from the wrong place — a journal window spanning two runs, a progress file
// describing a FINISHED run while a new one was a minute old, a commit message quoted while the artefact
// was on disk. Every one of those was true of something; none was true of the thing being reported.
//
// So: issues, the milestone and merges are READ, from GitHub and from git. A gate result and the
// fleet-hours total cannot be read from either, so they come from `docs/board/reported/`, where the
// agent that RAN the command records its verbatim output, who ran it and when. An entry that is absent or
// older than `staleAfterHours` is printed as "not reported since <date>" — never omitted, and never
// estimated. Where the report cannot verify something it says so; that is the whole design.
//
// It writes to stdout by default. `--post` publishes it as a comment on the board-report issue, so the
// generating and the publishing are separate acts and a bad report can be seen before it is posted.
import { changedFiles } from "./lib/changed-files.ts";
import { readFileSync, existsSync, readdirSync} from "node:fs";
import { OUT_OF_RELEASE_LABEL } from "./project-vocabulary.ts";
import path from "node:path";
import { REPO } from "./project-identity.ts";
// A LEAF module with no imports of its own (#804), so this cannot form a cycle -- the same property that
// let `close-rows-for-merged-pr.ts` import it under the no-`pnpm install` constraint.
import { READY_LABEL } from "./claim-labels.ts";
// The gate predicates live in `board-gates.ts` (#429), a module with no process in it, so a test of the
// selection runs where a test of this file cannot. Re-exported: no importer of this file changes.
import { latestVerdictGate } from "./board-gates.ts";
import { assertNoLeakInArgv } from "./lib/leak-patterns.ts";
import { rows } from "./plugins/rows.ts";
import { foundByChairman } from "./found-by-chairman.ts";
import { REPORT_SOURCE, ROOT, composeConflictMetrics, git, mergeState } from "./board-data-reading.ts";
export { MEDIAN, MINUTE_MS, P90, PR_WINDOW_LIMIT, ROOT, composeConflictMetrics, git, hotspotFiles, mergeLifetimeMinutes, mergeState, mergedPRNeededReconciliation, prsClosedUnmerged, prsMerged, prsOpened } from "./board-data-reading.ts";
export { gateVerdicts, isConformanceGate, latestVerdictGate, worstVerdict } from "./board-gates.ts";

// RE-EXPORTED, not restated -- issue #92. Five other modules import `REPO` from here, so it stays exported
// at this path; `repo-identity.mjs` is the single declared value now, and this is one of its callers.
export { REPO };
export const MILESTONE = "v0.1.0 — first publish";
export const HOURS_MS = 3600_000;

export const READ_SET = ["docs/board/reported", ...(REPORT_SOURCE.startsWith("..") ? [] : [REPORT_SOURCE])];

// PAGED TO EXHAUSTION, AND COMPLETENESS IS PROVED RATHER THAN ASSUMED (#2435).
//
// This read `--limit 200`, then `--limit 1000` and refused a listing of exactly the limit. On 2026-09-24
// the tracker passed 1000 and the refusal -- correct -- stopped the daily board edition, the fourth
// bounded-listing cliff (`branches:stranded` #321, `ready-label-audit` #378, the 200 limit). **A higher
// number only moves the cliff**, and `gh issue list` cannot page, so this walks `issues(first, after)` by
// cursor and compares what it collected with the `totalCount` the same query reports. A count that
// matches is proof; a page that fails, a cursor that stops advancing, or a shortfall is a REFUSAL, never
// the pages that were read. That refusal is the part that cannot rot.
// A backstop against a cursor that never ends, not a cap on the tracker: 500 pages is 50,000 issues.
const MAX_ISSUE_PAGES = 500;

/** A row that is not work: a container, or a process row. NOT counted, and the document says so.
 *
 * `#20` is the whole reason this exists. It is the daily board report itself -- its comments ARE the
 * editions -- so it is an open issue that will never close and can never be worked. Counted, it inflates
 * "road to version one" by one for ever and the number quietly stops meaning what a reader thinks.
 *
 * EXCLUDED BY RULE AND THE RULE IS PRINTED, which is the whole point: a count that silently drops rows is
 * worse than one that counts the wrong thing, because nobody can tell. Section 6 states the exclusion
 * beside the figure.
 */
export const META_LABEL = "meta";

/** Real work, deliberately not in this release. Carried INSTEAD of a milestone, never alongside one.
 *
 * THE RULE IS: every open row carries a milestone or this label, and there is no third state. A row with
 * neither is a tracker defect rather than a judgement call, and `unclassified()` below is what makes that
 * checkable instead of a thing somebody notices.
 *
 * It exists because two counts on one page disagreed about one row. #290 -- `git stash` is repo-global
 * across worktrees -- is real work that is not in the release, so the open-items total counted it and the
 * blocker count could not. Neither number was wrong; the page had no way to say why they differed. The
 * footnote beside the total now names how many rows are in this state, so the two reconcile BY
 * CONSTRUCTION rather than by a reader working it out. Ruled by `ceo` 2026-09-07; see issue #290.
 *
 * IMPORTED, NOT REDECLARED (#2619, child 3d of #69): the label is `project-vocabulary.ts`'s field, and
 * `ready-label-audit.ts` in turn imports it from here so the fact stays in the one place this module
 * already exposed it.
 */
export { OUT_OF_RELEASE_LABEL };

export function outOfRelease(list: any[]) {
  return list.filter((i: any) => labelsOf(i).includes(OUT_OF_RELEASE_LABEL));
}

/** Open rows carrying NEITHER a milestone nor `out-of-release` -- the state the rule forbids.
 *
 * Reported rather than absorbed. A row here is counted in the total and invisible to every milestone
 * figure, which is exactly the disagreement this pair of functions exists to end -- so silently tolerating
 * it would rebuild the fault inside the fix.
 */
export function unclassified(list: any[]) {
  return list.filter((i: any) => !i.milestone && !labelsOf(i).includes(OUT_OF_RELEASE_LABEL));
}

function labelsOf(i: any) {
  return i.labelNames ?? i.labels?.map((label: any) => label.name) ?? [];
}

/**
 * The rows that are PICKABLE -- `ready` and nothing has claimed them yet.
 *
 * ONE DERIVATION, because there were about to be two. `board-report.ts` carried
 * `open.filter(i => i.labelNames.includes("ready"))` inline, and #912's work-gate needs the identical
 * question to decide whether an idle engineer has anything to be woken FOR. A second copy would be the
 * fact-stated-twice shape this file's own header names as the repo's most-repeated defect -- and worse
 * than usual here, because the two readers would disagree about whether the org has work while each
 * reported confidently.
 *
 * THE LITERAL COMES FROM `claim-labels.ts`, never from here. That leaf module exists (#804) precisely
 * because `"ready"` had been spelled in three files; the inline copy in `board-report.ts` was a fourth
 * that predated it. Importing the constant means this follows a rename by construction.
 *
 * `labelsOf` rather than `i.labelNames` directly: the inline version threw on any payload carrying
 * `labels[].name` instead, which is the shape `issues()` returns from a different query.
 */
export function readyRows(list: any[]) {
  return list.filter((i) => labelsOf(i).includes(READY_LABEL));
}

/** The two numbers this report cannot compute, and how it refuses to invent them. */
/** The recorded numbers, ONE FILE PER ENTRY (#159).
 *
 * It was a single JSON file that several agents record into, so two recorders appending two entries that
 * do not disagree about anything still produced a textual conflict -- JSON is line-oriented to git and
 * semantic to a reader. `git log` on it showed six different subjects moving the same 14,924 bytes, and
 * hand-resolving a conflict there risks precisely what the file exists to prevent: a number surviving
 * into the board document from a run nobody can name.
 *
 * NAMED BY THE ENTRY'S OWN IDENTITY, NEVER BY POSITION -- `ARRAY_IDENTITY` in board-summary-check.ts
 * already keys gates on `command` and achievements on `issue`, and this follows it rather than inventing
 * a second scheme. Position-keyed names are the defect `withRealisticScale` paid for: inserting one entry
 * re-labels every entry after it.
 */
const REPORTED_DIR = "docs/board/reported";

/** WHICH SUBDIRECTORIES HOLD ENTRIES — declared ONCE and exported.
 *
 * `board-summary-check` built the same list inline, so adding a third kind meant remembering two places
 * and the second would be forgotten silently. Found in review of #159; it is the fact-stated-twice shape
 * that this very migration's commit message cites, reintroduced by the migration itself.
 */
export const REPORTED_KINDS = ["gates", "achievements"];

/**
 * The capture age a real-page gate printed, pulled from its own verbatim output rather than retyped by a
 * human -- issue #128. `rules:real-pages` computes and prints this line itself
 * (`*** 298 hour(s) between the oldest and newest, so this compares a MIXED population against one
 * baseline`); the defect was that everything downstream of the recorded entry re-typed a bare figure and
 * dropped it. The board document quotes a gate's output verbatim already, so once the recording keeps the
 * line this needs only to find it, never to compute it -- a second computation of the same spread is
 * exactly the fact-stated-twice shape this file's own header warns about.
 *
 * @returns the gate's own spread sentence, or null when it printed none (not a real-page
 *   result, or an older recording taken before the gate stated its spread)
 */
export function realPageCaptureAge(gateOutput: string | undefined): string | null {
  if (!gateOutput) return null;
  const spread = gateOutput.match(/\*{0,3}\s*\d+\s*hour\(s\)\s*between the oldest and newest[^\n]*/i);
  if (spread) return spread[0].replace(/^\*+\s*/, "").trim();
  // A PARSER THAT ONLY READS THE WARNING GOES SILENT ON THE GOOD NEWS.
  //
  // The gate prints `*** N hour(s) between the oldest and newest` only when the spread is WIDE enough to
  // warn about. So on 2026-09-07, when #82's refresh took it from 304 hours to about one, this returned
  // null and the row simply stopped mentioning the spread -- which a reader compares against yesterday's
  // "304 hours, a MIXED population" and reads as the figure being WITHDRAWN rather than the problem being
  // fixed. The single most important improvement in the run would have been invisible for being good.
  //
  // So fall back to the timestamps the gate prints EVERY time, and say which of the two it is. This is
  // derived from the gate's own output rather than retyped from a message, and the distinction is stated
  // on the page rather than left for a reader to assume.
  return computedCaptureSpread(gateOutput);
}

/** The spread computed from the per-role capture ranges the gate always prints, or null if it printed none.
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
 * HAS THE WORLD MOVED UNDER AN AUTHORED ACHIEVEMENT? — the one section of the board document no gate
 * computes, and therefore the one nothing ever re-checks.
 *
 * Section 3 is authored on purpose: what the product can now DO is not derivable from an API. The cost is
 * that an entry is true when written and nothing asks again. Measured 2026-09-06 (#90), entry [2] read
 * *"a rule that had never been demonstrated on a real page now has a page to demonstrate it on — written,
 * not yet captured"*. Every clause was true when written; by the time it would have reached the board
 * three were false, including a citation of an issue that had been closed as superseded. **It was caught
 * by a person happening to re-read it. Nothing in the pipeline could have.**
 *
 * THIS DOES NOT JUDGE THE CLAIM, which is unanswerable. It asks the cheap question the data already
 * supports: the entry cites an issue and carries a timestamp, so *did the world move under this
 * sentence?* A machine can ask GitHub whether that issue is still open without understanding a word.
 *
 * A CLOSED ISSUE IS NOT THE FINDING, and the first version of this got that wrong. An achievement is by
 * definition something FINISHED, so the issue that tracked it closes — refusing every entry citing a
 * closed issue means the board can only ever be told about UNFINISHED work, and each entry decays into
 * unrenderable the moment its own row closes. `product-manager` caught it: the implementation took the
 * row's wording more literally than it meant.
 *
 * **What the row asks is weaker and sufficient: the world moved under this sentence, so somebody look.**
 * The satisfying act is RE-AFFIRMATION, not a live reference, and `at` is what records it. So:
 *
 *   closed reference + `at` LATER than the closure   -> a good entry: somebody looked after it moved
 *   closed reference + `at` OLDER than the closure   -> the one to refuse: nobody has looked since
 *
 * A strictly smaller population than "cites a closed issue", and the one the row was written about.
 *
 * `affirmed` remains the explicit escape, and it is a field rather than a flag: it carries WHY the claim
 * still stands. A bare boolean would let the guard be cleared by a keystroke with no thought, which is
 * how a refusal becomes a formality — the reason every EXEMPT table here demands a reason, not a name.
 *
 * @returns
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
    // Evaluated only where the else-if reaches it, as the condition it names always was.
    const isClosedAfterAffirmed = (): boolean => state?.state === "CLOSED" && !affirmed
      && Date.parse(entry.at) < Date.parse(state.closedAt ?? "");
    // UNKNOWN IS NOT OPEN. An issue the listing did not carry is a question that could not be asked --
    // reporting it as fine is the "unchecked is not clean" defect, and reporting it as CLOSED would
    // refuse an edition over a paging limit. It gets its own sentence.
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

// #466 (C5): CONFLICT METRICS, READ FROM THE REPOSITORY -- PRs opened/merged/closed over a stated window,
// lifetime to merge, a conflict signal, and the five most-touched files. Filed after #468 proved the
// closing pipeline works and ceo's own done-when criteria (p90 under an hour, no PR over four hours, no
// file touched by more than five PRs, zero conflicts, trunk green on every merge) needed a number nobody
// asserts by hand -- "until C5 exists, nobody can say whether the conflict fix worked except by a session
// asserting it, which is the thing the whole plan is trying to stop."
//
// EVERY FIGURE STATES ITS WINDOW, because two correct counts over different windows already read as a
// disagreement once (`whatMerged`'s own 17-vs-42 lesson, above). `since` travels with every function's
// return value rather than living only in the caller's variable name.
//
// A COUNT NOBODY CAN RECOMPUTE IS AN OPINION -- `conflictMetrics`'s own `method` field states the connection
// reads and the git commands used, the same way `fleet-hours`'s own `method` field does, so a board
// record copies it rather than retyping it.

/**
 * The LIVE entry, the one `board-report.ts` calls for every edition: the composition above, reading GitHub
 * through `gh`. No test calls it (#1407).
 */
export function conflictMetrics(since: string) {
  return composeConflictMetrics(since, { run: gh });
}

// EVERY SPAWN SCRUBS `GIT_*`, and this file is the one where getting it wrong is worst.
//
// git exports `GIT_DIR`/`GIT_WORK_TREE` into any hook environment, and a spawned git with an inherited
// env obeys `GIT_DIR` over `cwd` -- that is not a hypothetical, it redirected fifteen real commits in this
// repo on 2026-09-06. The board report READS LOCAL BRANCHES AND THE PUSH STATE; those are the two lines it
// exists to produce, and the two nothing else can check. Under a leaked `GIT_DIR` it would report a merge
// count and a push state from a different repository entirely, confidently and with a source line
// attached. A report that is wrong about which repository it read is worse than no report.
//
// `gh` is scrubbed too. Every call here passes `--repo` explicitly so it does not resolve from git
// remotes, but `gh` shells git internally and the scrub costs nothing -- the defence should not depend on
// knowing which subprocess reads which variable.
export function gh(args: string[]) {
  // #1053: the leak check lives in the SPAWN HELPER, so every consumer of this `gh` is covered and so is
  // every call somebody adds to one tomorrow. Four of the eight writers #1053 names reach GitHub through
  // this one function. (A11-160, step 8: the process is the code host's, started in `ROOT` with the git
  // variables of a hook taken off and the 32 MiB this file has always allowed; the guard is this file's.)
  return rows().runnerWith({ cwd: ROOT, withoutGitEnv: true, maxBuffer: 32 * 1024 * 1024, guard: (argv) => assertNoLeakInArgv(rows().command, [...argv]) })(args);
}

/** Refuse to publish anything assembled from a read set that is not `main`'s.
 *
 * Refusing rather than publishing a partial edition, and SAYING SO in the log: a board output that
 * silently quotes an unreviewed gate entry is worse than a missing one, because a missing edition is
 * visible and a wrong number is not. Returns the reason, or null when it is safe.
 */
export function readSetIsNotMain() {
  const uncommitted = git(["status", "--porcelain", "--", ...READ_SET]);
  // #939, two defects on one line. `--no-renames` (through `changedFiles`), so a read-set file MOVED is
  // seen; and `origin/main`, not local `main`, which in a shared checkout has been measured over a thousand
  // commits stale -- this refusal exists to say the read set is not main's, and it was asking the wrong main.
  const offMain = changedFiles(["origin/main"], { repoRoot: ROOT, pathspec: [...READ_SET] }).join("\n");
  if (!uncommitted && !offMain) return null;
  const lines = [];
  if (uncommitted) lines.push(`uncommitted changes:\n${uncommitted}`);
  if (offMain) lines.push(`differs from \`main\` (this checkout is on `
    + `\`${git(["rev-parse", "--abbrev-ref", "HEAD"])}\`):\n${offMain}`);
  return lines.join("\n");
}

/** Everything both outputs need, read once.
 */
export function collect(since: string) {
  const all = issues();
  // Counted rows only. `all` stays complete for state lookups; `open` is what the document reports.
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
    // `issues()` throws rather than return a partial listing, so a refused read ABORTS the document: there is no count to print, and none prints 0.
    foundByChairman: foundByChairman(all, new Date()),
    ...reported(),
  };
}

export function reported() {
  const metaPath = path.join(ROOT, REPORTED_DIR, "meta.json");
  // DERIVED FROM `REPORTED_KINDS`, not repeated. This line read `gates: readEntries("gates"),
  // achievements: readEntries("achievements")` until 2026-09-07 -- so the constant governed one call site
  // and this one restated it, which is the fact-stated-twice shape the constant was introduced to remove.
  // Caught by mutation: shrinking `REPORTED_KINDS` changed nothing here, because nothing here read it.
  const raw = { ...(existsSync(metaPath) ? JSON.parse(readFileSync(metaPath, "utf8")) : {}),
    ...Object.fromEntries(REPORTED_KINDS.map((kind) => [kind, readEntries(kind)])) };
  const staleMs = (raw.staleAfterHours ?? 24) * HOURS_MS;
  const fresh = (entry: any) => Date.now() - Date.parse(entry.at) < staleMs;
  const gates = (raw.gates ?? []).filter((g: any) => g.at && Number.isFinite(Date.parse(g.at)));
  // #429: THE VERDICT SLOT, not the newest of any kind -- see `latestVerdictGate`'s own header.
  const latest = latestVerdictGate(gates);
  // EVERY GATE, not just the newest. Section five recommended "buying nothing yet" while the record held
  // the measurement that answered it, because the document could not SEE any gate but the latest -- so
  // the prose was hand-written and went stale the moment the re-run landed. A section that states a
  // figure is absent while `reported.json` carries it is the failure this file exists to prevent.
  return { latestGate: latest, gateIsFresh: latest ? fresh(latest) : false, fleetHours: raw.fleetHours,
    gates, achievements: raw.achievements ?? [] };
}

function readEntries(kind: string) {
  const dir = path.join(ROOT, REPORTED_DIR, kind);
  if (!existsSync(dir)) return [];
  // ORDERED BY AN EXPLICIT SPARSE KEY, never by filename and never by date. The authored order is not
  // chronological -- checked, not assumed -- and the document renders in it, so filename order silently
  // reordered what the board reads. `order` is spaced by tens: inserting between two entries picks a
  // value between them and re-labels nothing, which is the property this whole change is for.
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

/** The rows the document COUNTS. `issues()` stays complete -- a meta row still needs its state resolved.
 */
export function countable(list: any[]) {
  return list.filter((i) => !(i.labelNames ?? i.labels?.map((label: any) => label.name) ?? []).includes(META_LABEL));
}

/** Every issue in the repository, open and closed, or a thrown refusal that names why it could not prove
 * the listing complete.
 * @param [deps] `run` is the `gh` call; a test hands in recorded pages. `repo` (#4080) is the tracker
 * @param deps.run `run` is the `gh` call
 * @param deps.repo `repo` (#4080) is the tracker
 * asked, `owner/name`: the edition reads every declared tracker, and left out it is `REPO`, the home tracker, exactly as before. */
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

/** @param run @param {string | null} after @param {string} repo `owner/name` */
function issuePage(run: (args: string[]) => string, after: string | null, repo: string) {
  const body = rows().issuePageOf({ repo, after, run });
  const page = body?.data?.repository?.issues;
  // `pageInfo` is part of the shape: an absent one must not read as "this was the last page".
  const isMalformedPage = !page || !Array.isArray(page.nodes) || !Number.isInteger(page.totalCount)
    || typeof page.pageInfo?.hasNextPage !== "boolean";
  if (isMalformedPage) {
    throw new Error(`unexpected response shape: ${JSON.stringify(body).slice(0, 200)}`);
  }
  return page;
}

/** One issue in the shape `gh issue list --json` returned, which is what every consumer reads.
 * `closedAt` is `null` for an open issue where `gh issue list` printed the zero date; every reader
 * gates it on `state === "CLOSED"` or takes `?? null`, so the two read the same.
 */
function issueRow(node: any) {
  if (node.labels.totalCount > node.labels.nodes.length) {
    throw new Error(`#${node.number} carries ${node.labels.totalCount} labels and only ${node.labels.nodes.length} were read`);
  }
  const { labels, ...rest } = node;
  return { ...rest, labels: labels.nodes, labelNames: labels.nodes.map((label: any) => label.name) };
}

/** Commits whose author is not the repository owner — a KNOWN DEFECT, printed so the board reads it as
 * one rather than discovering it. Issue #7 carries the cause and the decision (history stays).
 */
export function misAuthored(since: string) {
  const log = git(["log", "main", `--since=${since}`, "--format=%h\t%ae"]);
  if (!log) return [];
  return log.split("\n").map((line) => line.split("\t"))
    .filter(([, email]) => !email.endsWith("@users.noreply.github.com") && email !== "")
    .map(([sha, email]) => ({ sha, email }));
}

