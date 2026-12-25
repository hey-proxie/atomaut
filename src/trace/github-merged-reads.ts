/**
 * What a run reads of GitHub for the merged rows and pull requests, the open rows, the moves and the subjects the wakes name, within the call budget.
 */
import { MOVES } from "./aggregate.ts";
import type { Move, TrackerClass } from "./aggregate.ts";
import { toolRepositoryIn } from "../project/project-config.ts";
import type { PullRequest } from "../readings/wakes-per-row.ts";
import { rowsClosedBy } from "../readings/wakes-per-row.ts";
import type { TraceEvent } from "./store.ts";
import { subjectOf, subjectsOf as subjectsOfKey } from "./store.ts";
import { declaredRegionFiles } from "../specs/region-paths.ts";
import { readGithubEvents } from "./github-events.ts";
import { rowTracker } from "../row-tracker.ts";
import { BUDGET_SPENT, budgetedGh, isSpent } from "./github-budget.ts";
import type { ProjectDeclaration } from "../project/project-config.types.ts";

const LIST_PAGE = 100;
export const LIST_MAX_PAGES = 30;

/** `Named` is a row, or a pull request of the primary repository (`repo` null) or of a keyed one (its short name). */
type Named = { number: number; isPull: boolean; repo: string | null; };

/**
 * Which row or pull request, as one string: the form `githubEventsOfMerged` keeps its `merged` set in.
 * @param named the row or pull request
 * @param named.number its number
 * @param named.isPull whether it is a pull request
 * @param named.repo its repository's short name, or null for the primary repository
 */
const nameOf = ({ number, isPull, repo }: Named) => (isPull ? `${repo ?? "primary"}#${number}` : `row ${number}`);

/**
 * The answer already in hand for `path`, so a read that was made once to ask a question is not made again to answer it.
 * @param replay the answer in hand and the read it answers
 * @param replay.path the one-argument read whose answer is held
 * @param replay.reply the reply already got for that read
 * @param replay.gh the function that makes every other read
 */
const replaying = ({ path, reply, gh }: { path: string; reply: any; gh: (args: string[]) => any; }) => (args: string[]) => (args.length === 1 && args[0] === path ? reply : gh(args));

/** What of GitHub's reading of a subject a run may take as read: `unchanged(path)` is true when the run got a 304 for it, `forget(path)` drops the validator of a subject whose reading did not finish. */
const NO_VALIDATORS = { unchanged: (_path: string) => false, forget: (_path: string) => {} };

/**
 * The repository a named subject lives in: the row repository unless the wake named another of the owner's.
 * @param asked the subject and the row repository
 * @param asked.subject the row or pull request named
 * @param asked.rowRepo the repository of the rows, as owner/name
 */
const repoOfNamed = ({ subject, rowRepo }: { subject: Named; rowRepo: string; }) => (subject.repo === null ? rowRepo : `${rowRepo.split("/")[0]}/${subject.repo}`);

/**
 * The path of the record a subject's reading starts from, which is the key its validator is kept under: `pulls/N` for a pull request, `issues/N` for a row.
 * @param asked the subject and the row repository
 * @param asked.subject the row or pull request named
 * @param asked.rowRepo the repository of the rows, as owner/name
 */
const recordPathOf = ({ subject, rowRepo }: { subject: Named; rowRepo: string; }) => `repos/${repoOfNamed({ subject, rowRepo })}/${subject.isPull ? "pulls" : "issues"}/${subject.number}`;

/**
 * The time each package's move row closed (#3967), from the row itself: one counted call each, made with `gh`. A stop of the budget leaves `at` null, printed `not held`, never a guess; any other failure is thrown.
 * The rows are those of the one project the packages left, which declares both of them in `code`. Any other project has no row of those numbers in `rowRepo`: nothing is asked and no move is reported (HEY-8).
 */
export function readMoves({ rowRepo, code, gh }: { rowRepo: string; code: readonly { repo: string }[]; gh: (args: string[]) => any; }): Move[] {
  const declaresBoth = MOVES.every((move) => code.some(({ repo }) => repo === move.repo));
  return (declaresBoth ? MOVES : []).map((move) => {
    try {
      const closedAt = gh([`repos/${rowRepo}/issues/${move.row}`]).closed_at;
      return { ...move, at: closedAt ? Date.parse(closedAt) : null };
    } catch (error) {
      if (isSpent(error)) return { ...move, at: null };
      throw new Error(`gh api repos/${rowRepo}/issues/${move.row}: could not read when the move closed`, { cause: error });
    }
  });
}

/**
 * Each merged row's tracker by its Region, as `row-file` files a row (`rowTracker`): one counted read of each row's body, until the budget is spent. A row the budget cut
 * is not in the map, and its week is PARTIAL. A Region that is missing or unreadable is `unclassified`, never read as org by default.
 * @param asked the rows to classify and what reads them
 * @param asked.rows the merged rows
 * @param asked.rowRepo the repository of the rows, as owner/name
 * @param asked.declaration the project's declaration
 * @param asked.gh the reader of gh api answers
 */
export function readTrackers(asked: { rows: number[]; rowRepo: string; declaration: ProjectDeclaration; gh: (args: string[]) => any; }): Map<number, TrackerClass> {
  const trackerOf = new Map<number, TrackerClass>();
  fillTrackers(trackerOf, asked);
  return trackerOf;
}

function fillTrackers(trackerOf: Map<number, TrackerClass>, { rows, rowRepo, declaration, gh }: Parameters<typeof readTrackers>[0]) {
  try {
    for (const row of rows) trackerOf.set(row, trackerClassOf(gh([`repos/${rowRepo}/issues/${row}`]).body, declaration));
  } catch (error) {
    if (!isSpent(error)) throw error;
  }
}

function trackerClassOf(body: string | null | undefined, declaration: ProjectDeclaration): TrackerClass {
  if (typeof body !== "string") return "unclassified";
  const { tracker, unreadable } = rowTracker(declaredRegionFiles(body), declaration, declaration.tracker);
  if (unreadable) return "unclassified";
  return tracker.repo === toolRepositoryIn(declaration.tracker) ? "org" : "product";
}

/**
 * What the run must know before it can place a single week: the merged pull requests of every code repository, then which rows are open. Both are counted calls. Without the pull
 * requests there is no list of merged rows, so a stop (the budget, or the floor) that cannot list them is an ERROR (a partial list would print smaller weeks); the open rows are optional, and a stop
 * before them leaves them unknown (`null`, printed `not asked`).
 * @param listing the repositories to list, the rows' repository, the window, the reader and the budget
 * @param listing.repos the code repositories whose pull requests are listed
 * @param listing.rowRepo the repository of the rows
 * @param listing.window the start and end of the merge window
 * @param listing.window.from the earliest merge time
 * @param listing.window.to the latest merge time
 * @param listing.gh the budgeted gh reader
 * @param listing.budget the most calls the run may make
 */
export function readListings({ repos, rowRepo, window, gh, budget }: { repos: string[]; rowRepo: string; window: { from: number; to: number; }; gh: ReturnType<typeof budgetedGh>; budget: number; }) {
  try {
    const pulls = repos.flatMap((repo) => listMergedPulls({ repo, window, gh }));
    return { pulls, openRows: openRowsWithin({ rowRepo, gh }) };
  } catch (cause) {
    if (!isSpent(cause)) throw cause;
    throw listingStopped({ gh, budget, cause });
  }
}

/**
 * Merged pull requests of one repository in the window, one counted call per page of the pull requests list, NEWEST UPDATE FIRST, read until a page reaches a pull request last updated
 * before the window: a pull request merged in the window was updated at or after its merge, so none can be further down. This is the REST list on the `core` pool; the search API it replaces
 * (30 calls a minute per user, 1,000 results at most) is not used. A list that is not finished in LIST_MAX_PAGES is REFUSED, not cut short, because a week missing its pull requests
 * prints as a smaller week: `--since` is narrowed instead.
 * The list is in update order, which moves between two runs, so the sort fixes the order of tied lines.
 * @param listing the repository to list, the window, and the reader
 * @param listing.repo the repository whose pull requests are listed
 * @param listing.window the start and end of the merge window
 * @param listing.window.from the earliest merge time
 * @param listing.window.to the latest merge time
 * @param listing.gh the budgeted gh reader
 */
export function listMergedPulls({ repo, window, gh }: { repo: string; window: { from: number; to: number; }; gh: (args: string[]) => any; }): PullRequest[] {
  const { items, reached } = pagedList({ gh, path: `repos/${repo}/pulls`, params: ["state=closed", "sort=updated", "direction=desc"], done: (page) => page.some((pull) => Date.parse(pull.updated_at) < window.from) });
  if (!reached) throw new Error(`${repo} has more than ${LIST_MAX_PAGES * LIST_PAGE} closed pull requests updated since ${new Date(window.from).toISOString()}; a list cut short would print smaller weeks, so narrow --since`);
  const inWindow = items.filter((pull) => pull.merged_at && Date.parse(pull.merged_at) >= window.from && Date.parse(pull.merged_at) <= window.to);
  inWindow.sort((a, b) => Date.parse(a.merged_at) - Date.parse(b.merged_at) || a.number - b.number);
  return inWindow.map((pull) => ({ repo, number: pull.number, createdAt: pull.created_at, mergedAt: pull.merged_at, body: pull.body ?? "" }));
}

/**
 * Every item of a REST list, one counted call per page, until a page comes back short (the end of the list), `done` says the pages read hold what was wanted, or LIST_MAX_PAGES have been
 * read: that last is `reached: false`, and a caller must refuse it rather than print a list that stops part way without saying so.
 * @param list the list to read
 * @param list.gh the reader of gh api answers
 * @param list.path the REST path of the list
 * @param list.params the extra name=value parameters sent with each page
 * @param list.done whether a page reached what was wanted, which stops the reading
 */
export function pagedList({ gh, path, params = [], done = () => false }: { gh: (args: string[]) => any; path: string; params?: string[]; done?: (page: any[]) => boolean; }): { items: any[]; reached: boolean; } {
  const items: any[] = [];
  for (let page = 1; page <= LIST_MAX_PAGES; page += 1) {
    const reply = appendPage(items, gh(["-X", "GET", path, ...params.flatMap((param) => ["-f", param]), "-f", `per_page=${LIST_PAGE}`, "-f", `page=${page}`]), path);
    if (reply.length < LIST_PAGE || done(reply)) return { items, reached: true };
  }
  return { items, reached: false };
}

function appendPage(items: any[], reply: unknown, path: string): any[] {
  if (!Array.isArray(reply)) throw new Error(`gh api ${path}: the reply carried no list where one was expected`);
  items.push(...reply);
  return reply;
}

/**
 * The error of a run that a stop kept from listing the merged pull requests: what stopped it, and what to do. It carries the stop's code, so the entry point prints it without a stack.
 * @param stopped the stop and the budget it ran under
 * @param stopped.gh the budgeted reader that stopped
 * @param stopped.budget the calls the run was given
 * @param stopped.cause the error the listing threw
 */
function listingStopped({ gh, budget, cause }: { gh: ReturnType<typeof budgetedGh>; budget: number; cause: unknown; }) {
  const reason = gh.stopped?.reason;
  const why = reason === "floor" ? `stopped at the floor: ${gh.stopped?.message} to list the merged pull requests` : reason === "failure" ? `${gh.stopped?.message}, listing the merged pull requests` : `--calls ${budget} is too small to list the merged pull requests`;
  const remedy = reason === "floor" ? "wait for the pool to refill" : reason === "failure" ? "run it again" : "raise --calls";
  return Object.assign(new Error(`${why} (${gh.calls} made): no week can be placed without that list, and a part of it would print smaller weeks; ${remedy}`, { cause }), { code: BUDGET_SPENT });
}

function openRowsWithin({ rowRepo, gh }: { rowRepo: string; gh: ReturnType<typeof budgetedGh>; }): number[] | null {
  try {
    return listOpenRows({ rowRepo, gh });
  } catch (error) {
    if (isSpent(error)) return null;
    throw error;
  }
}

/**
 * The rows GitHub says are open now, one counted call per page, pull requests (which the issues endpoint also lists) left out.
 * @param asked the rows' repository and the gh reader
 * @param asked.rowRepo the repository of the rows, as owner/name
 * @param asked.gh the reader of gh api answers
 */
export function listOpenRows({ rowRepo, gh }: { rowRepo: string; gh: (args: string[]) => any; }): number[] {
  const { items, reached } = pagedList({ gh, path: `repos/${rowRepo}/issues`, params: ["state=open"] });
  if (!reached) throw new Error(`gh api repos/${rowRepo}/issues: more than ${LIST_MAX_PAGES} pages; refusing to call a row open on part of the list`);
  return items.filter((item) => !item.pull_request).map((item) => item.number);
}

/**
 * What the aggregate reads of GitHub: for the merged rows, their own events (the claim, which gives the wall-clock) and those of the pull requests that closed them. OLDEST MERGE
 * FIRST, and it STOPS when `gh` (budgeted: see `budgetedGh`) refuses a call: a backfill of three weeks is about nine thousand REST calls, and the pool is the whole org's. A merged pull
 * request and a closed row do not change, so what the store already holds of one is not read again: a second run continues where the first stopped. What was not read is
 * returned, so a week that depends on it is marked PARTIAL.
 * @param merged the merged pull requests and what the store holds of them
 * @param merged.pulls the merged pull requests read
 * @param merged.rowRepo the repository of the rows, as owner/name
 * @param merged.held the events the store holds
 * @param merged.gh the budgeted gh reader
 */
export function githubEventsOfMerged({ pulls, rowRepo, held, gh }: { pulls: PullRequest[]; rowRepo: string; held: TraceEvent[]; gh: (args: string[]) => any; }) {
  const merged = new Set(held.filter((event) => event.kind === "merged" && event.pr !== null).map((event) => `${event.repo ?? "primary"}#${event.pr}`));
  const closed = new Set(held.filter((event) => event.kind === "closed" && event.row !== null).map((event) => event.row));
  const events: TraceEvent[] = [];
  const unreadRows: number[] = [];
  const reading: MergedReading = { merged, closed, rowRepo, gh, events, unreadRows, stopped: false };
  for (const pull of [...pulls].sort((a, b) => Date.parse(a.mergedAt) - Date.parse(b.mergedAt))) readMergedPull(pull, reading);
  return { events, unreadRows };
}

type MergedReading = { merged: Set<string>; closed: Set<number | null>; rowRepo: string; gh: (args: string[]) => any; events: TraceEvent[]; unreadRows: number[]; stopped: boolean; };

function readMergedPull(pull: PullRequest, reading: MergedReading) {
  const closes = rowsClosedBy(pull.body ?? "", reading.rowRepo);
  const pending = pendingOf(pull, closes, reading);
  const left = reading.stopped ? pending : readUntilSpent(pull, pending, reading);
  if (isUnfinished(left)) reading.unreadRows.push(...closes);
}

function pendingOf(pull: PullRequest, closes: number[], { merged, closed, rowRepo }: MergedReading) {
  return { pull: !merged.has(`${pull.repo === rowRepo ? "primary" : pull.repo.split("/")[1]}#${pull.number}`), rows: closes.filter((row) => !closed.has(row)) };
}

function readUntilSpent(pull: PullRequest, pending: { pull: boolean; rows: number[]; }, reading: MergedReading) {
  const read = readPull({ pull, pending, rowRepo: reading.rowRepo, gh: reading.gh });
  reading.events.push(...read.events);
  Object.assign(reading, { stopped: isUnfinished(read.left) });
  return read.left;
}

function isUnfinished({ pull, rows }: { pull: boolean; rows: number[]; }) {
  return pull || rows.length > 0;
}

/**
 * Read what `pending` names of one pull request and the rows it closes, until the budget is spent. A subject whose reading the budget cut off is NOT stored (its events come back only
 * from a whole reading); what finished before it is. Returns what is still pending, which is non-empty only when the budget stopped it.
 * @param asked the pull request, what is pending of it, and the rows
 * @param asked.pull the pull request
 * @param asked.pending what is still to read: the pull request, and the rows it closes
 * @param asked.pending.pull whether the pull request is still to read
 * @param asked.pending.rows the rows still to read
 * @param asked.rowRepo the repository of the rows, as owner/name
 * @param asked.gh the budgeted gh reader
 */
function readPull(asked: { pull: PullRequest; pending: { pull: boolean; rows: number[]; }; rowRepo: string; gh: (args: string[]) => any; }) {
  const events: TraceEvent[] = [];
  const left = { ...asked.pending };
  readPending(asked, { events, left });
  return { events, left };
}

function readPending({ pull, rowRepo, gh }: Parameters<typeof readPull>[0], { events, left }: { events: TraceEvent[]; left: { pull: boolean; rows: number[]; }; }) {
  try {
    if (left.pull) readPendingPull({ pull, rowRepo, gh }, { events, left });
    if (left.rows.length > 0) readPendingRows({ rowRepo, gh }, { events, left });
  } catch (error) {
    if (!isSpent(error)) throw error;
  }
}

function readPendingPull({ pull, rowRepo, gh }: { pull: PullRequest; rowRepo: string; gh: (args: string[]) => any; }, { events, left }: { events: TraceEvent[]; left: { pull: boolean; rows: number[]; }; }) {
  events.push(...pullEventsOf({ pull, rowRepo, gh }));
  Object.assign(left, { pull: false });
}

function readPendingRows({ rowRepo, gh }: { rowRepo: string; gh: (args: string[]) => any; }, { events, left }: { events: TraceEvent[]; left: { pull: boolean; rows: number[]; }; }) {
  events.push(...readGithubEvents({ rows: left.rows, prs: [], repo: rowRepo, gh }));
  Object.assign(left, { rows: [] });
}

/**
 * One pull request's own events, tagged with its repository's short name when it is a keyed repository's (how the store keeps `repo`).
 * @param read the pull request and the repository of the rows
 * @param read.pull the pull request, its number and repository
 * @param read.pull.number its number
 * @param read.pull.repo its repository, as owner/name or its short name
 * @param read.rowRepo the repository of the rows, as owner/name
 * @param read.gh the reader of gh api answers
 */
function pullEventsOf({ pull, rowRepo, gh }: { pull: { number: number; repo: string; }; rowRepo: string; gh: (args: string[]) => any; }) {
  const events = readGithubEvents({ rows: [], prs: [pull.number], repo: pull.repo, gh });
  return pull.repo === rowRepo ? events : events.map((event) => ({ ...event, repo: pull.repo.split("/")[1] }));
}

/**
 * What the aggregate reads of GitHub for the subjects the window's WAKES name: a repeat is `after a change` or `unchanged` only from the store's record of its row or pull request, and
 * `githubEventsOfMerged` reads only the merged ones, so a wake naming a row that is open, closed another way or closed in an earlier week had no record to read (349 of the 599 repeats of the
 * week of 2026-09-28, #3688). `held` is the store AFTER the merged reading was added to it: a subject it settles (see `settledIn`) is not read again, an OPEN one is read on every run because
 * its record grows. Oldest naming first, within the same budget, and it STOPS when `gh` refuses a call; what it did not reach is returned by name and stays `unexplained`, as does a key that names
 * none. A subject that cannot be read for another reason (a number GitHub does not know) is returned as `failed` with the message and the next one is tried: one key must not cost the week.
 * A validator is forgotten when its subject was not read to the end, so the next run does not take a half-read subject as read.
 * @param reading the events held, the window start, the repository of the rows, and the readers
 * @param reading.held the events the store holds
 * @param reading.since the earliest wake time read
 * @param reading.rowRepo the repository of the rows, as owner/name
 * @param reading.gh the budgeted gh reader
 * @param reading.validators the kept validators
 */
export function githubEventsOfNamed({ held, since, rowRepo, gh, validators = NO_VALIDATORS }: { held: TraceEvent[]; since: number; rowRepo: string; gh: ReturnType<typeof budgetedGh>; validators?: typeof NO_VALIDATORS; }) {
  const settled = settledIn(held);
  const filedRows = new Set(held.flatMap((event) => (event.source === "github" && event.kind === "filed" && typeof event.row === "number" ? [event.row] : [])));
  const events: TraceEvent[] = [];
  const unread: string[] = [];
  const failed: { subject: string; message: string; }[] = [];
  namedByWakes(held, since).filter((named) => !settled.has(nameOf(named))).forEach((subject) => readOneNamed(subject, { rowRepo, gh, filedRows, validators, events, unread, failed }));
  return { events, unread, failed };
}

/**
 * One subject a wake names, read as far as the budget allows: what it could not reach is listed as unread, and what GitHub refused as failed.
 * @param subject the row or pull request a wake named
 * @param reading the repository, the reader, the rows already filed, the validators, and the lists the outcome is added to
 * @param reading.rowRepo the repository of the rows, as owner/name
 * @param reading.gh the budgeted gh reader
 * @param reading.filedRows the rows whose filed event the store holds
 * @param reading.validators the kept validators
 * @param reading.events the events read so far
 * @param reading.unread the subjects not reached
 * @param reading.failed the subjects that could not be read, with the reason
 */
function readOneNamed(subject: Named, { rowRepo, gh, filedRows, validators, events, unread, failed }: { rowRepo: string; gh: ReturnType<typeof budgetedGh>; filedRows: Set<number>; validators: typeof NO_VALIDATORS; events: TraceEvent[]; unread: string[]; failed: { subject: string; message: string; }[]; }) {
  try {
    if (gh.stopped) {
      unread.push(nameOf(subject));
      return;
    }
    events.push(...readNamed({ subject, rowRepo, gh, filedRows, validators }));
  } catch (error) {
    recordNamedFailure(subject, error, { rowRepo, validators, unread, failed });
  }
}

/**
 * What a reading of one subject that threw leaves behind: its validator is forgotten, and the subject is listed as unread when the budget stopped it, else as failed.
 * @param subject the row or pull request a wake named
 * @param error what the reading threw
 * @param reading the repository, the validators, and the lists the outcome is added to
 * @param reading.rowRepo the repository of the rows, as owner/name
 * @param reading.validators the kept validators
 * @param reading.unread the subjects not reached
 * @param reading.failed the subjects that could not be read, with the reason
 */
function recordNamedFailure(subject: Named, error: unknown, { rowRepo, validators, unread, failed }: { rowRepo: string; validators: typeof NO_VALIDATORS; unread: string[]; failed: { subject: string; message: string; }[]; }) {
  validators.forget(recordPathOf({ subject, rowRepo }));
  if (isSpent(error)) unread.push(nameOf(subject));
  else failed.push({ subject: nameOf(subject), message: String((error as Error).message) });
}

/**
 * A ROW whose own record answers 304 and whose `filed` event the store holds has nothing new in its timeline: every event the store takes from it (a label, a claim comment, a close) moves the
 * issue's ETag, so its timeline read (51 of the 105 calls a map render spent on the subjects the wakes name, #4097) is skipped. A pull request is read whole: a check-run finishing moves no ETag of the pull request.
 * @param reading the subject to read and what is kept of it
 * @param reading.subject the row or pull request a wake named
 * @param reading.rowRepo the repository of the rows, as owner/name
 * @param reading.gh the reader of gh api answers
 * @param reading.filedRows the rows whose filed event the store holds
 * @param reading.validators the kept validators
 */
function readNamed({ subject, rowRepo, gh, filedRows, validators }: { subject: Named; rowRepo: string; gh: (args: string[]) => any; filedRows: Set<number>; validators: typeof NO_VALIDATORS; }) {
  if (subject.isPull) return pullEventsOf({ pull: { number: subject.number, repo: repoOfNamed({ subject, rowRepo }) }, rowRepo, gh });
  const path = recordPathOf({ subject, rowRepo });
  const reply = gh([path]);
  if (validators.unchanged(path) && filedRows.has(subject.number)) return [];
  return readGithubEvents({ rows: [subject.number], prs: [], repo: rowRepo, gh: replaying({ path, reply, gh }) });
}

/**
 * The rows and pull requests the wakes of the window name, each once, in the order a wake first named it. The oldest first, so that when the budget stops the reading it is the newest wakes that stay unexplained.
 * @param held the events the store holds
 * @param since the earliest wake time read
 */
function namedByWakes(held: TraceEvent[], since: number) {
  const wakes = held.filter((event) => event.kind === "wake" && event.causeKey && event.at >= since).sort((a, b) => a.at - b.at);
  return [...new Map(wakes.flatMap((wake) => namedByKey(String(wake.causeKey))).map((subject) => [nameOf(subject), subject])).values()];
}

/**
 * The rows and pull requests ONE ledger key names, the way `aggregate.ts` reads it, so what is read here is what a repeat is judged by. A key naming none (`ready-queue-empty`) names none.
 * @param key the cause key of a wake
 */
function namedByKey(key: string): Named[] {
  const named = { ...subjectOf(key), ...subjectsOfKey(key) };
  const numbers = (list: unknown[]) => list.filter((number) => typeof number === "number");
  return [
    ...numbers([named.row, ...(named.rows ?? [])]).map((number) => ({ number, isPull: false, repo: null })),
    ...numbers([named.pr, ...(named.prs ?? [])]).map((number) => ({ number, isPull: true, repo: named.repo ?? null })),
  ];
}

/**
 * What a reading can no longer change: a row that was closed, a pull request that was merged or closed. A subject with none of these is open, so its record grows and a stored reading may be stale.
 * @param held the events the store holds
 */
function settledIn(held: TraceEvent[]) {
  const github = held.filter((event) => event.source === "github");
  return new Set([
    ...github.flatMap(({ kind, row }) => (kind === "closed" && typeof row === "number" ? [nameOf({ number: row, isPull: false, repo: null })] : [])),
    ...github.flatMap(({ kind, pr, repo }) => (settlesPull(kind) && typeof pr === "number" ? [nameOf({ number: pr, isPull: true, repo: repo ?? null })] : [])),
  ]);
}

/**
 * Whether the event settles the pull request it names: it was merged, or it was closed. PURE.
 * @param kind the event's kind
 * @returns whether the event settles its pull request
 */
function settlesPull(kind: string): boolean {
  return kind === "merged" || kind === "closed";
}
