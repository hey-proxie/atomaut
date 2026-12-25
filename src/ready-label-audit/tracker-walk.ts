/**
 * How the audit reads its tracker: the scope its checks run in, the walk that asks GitHub for every page, and the open-row reads that every check starts from.
 */
import { REPO } from "../project/project-identity.ts";
import { rows as hostRows } from "../plugins/rows.ts";
import type { ListedIssue, ListedIssueField, ListedPullField } from "../plugins/contracts/code-host-rows-audit.types.ts";
import type { RowsRun } from "../plugins/contracts/code-host-rows.ts";
import { readRowsByLabel } from "../ticket-port/rows-by-label.ts";
import { asListJson } from "../ticket-port/rows-since.ts";
import { READY_LABEL } from "../claims/claim-labels.ts";

export type LabelledIssue = { number: number, title: string, labels: string[] };

type OpenIssueSetSummary = { agree: boolean; onlyExamined: number[]; onlyReported: number[]; };

/** The code host's runner for every GitHub read of this file, built when a read is made. */
export const ghRun = (): RowsRun => hostRows().runnerWith({ withoutGitEnv: true });

/**
 * The tracker the checks are about, and the code repository its pull requests are read from.
 * A module-level scope and not a parameter on every reader, because the checks are zero-argument closures in `CHECKS`; with no scope set, the readers use `REPO`.
 */
export type AuditScope = { key: string, repo: string, codeRepo: string };
let activeScope: AuditScope | null = null;

/** The repository the active tracker's issues are read from. */
export const trackerRepo = (): string => activeScope?.repo ?? REPO;

/** The repository the active tracker's pull requests are read from. */
export const codeRepo = (): string => activeScope?.codeRepo ?? REPO;

/**
 * A row as a reader of two trackers must name it: `#7` for the primary project's, `agent-org#7` for a keyed tracker's, because both trackers have a row 7.
 * @param number the row's issue number
 * @returns the row's name for the active tracker
 */
export const rowName = (number: number): string => (activeScope === null || activeScope.key === "" ? `#${number}` : `${activeScope.key}#${number}`);

/**
 * The most this walk will ask for before refusing to call a full page a total. A ceiling rather than a cap: reaching it is reported as a lower bound, never as an answer.
 */
const MAX_ISSUE_FETCH = 8000;

/**
 * Where a walk starts asking. Only a short page ends the walk, so this number changes the cost of the walk, never its answer.
 */
const FIRST_ASK = 500;

/**
 * One page of the tracker's issues, as `listUntilShort` asks for it.
 * @param given the listing to read
 * @param given.state the issue state to read
 * @param given.fields the fields of each issue
 * @param given.milestone when named, the rows of that milestone alone
 */
export const issuePages = ({ state, fields, milestone }: { state: "open" | "closed" | "all"; fields: readonly ListedIssueField[]; milestone?: string; }) =>
  (limit: number, what: string) => hostRows().issueListingOf({ repo: trackerRepo(), state, limit, fields, what, ...(milestone === undefined ? {} : { milestone }), run: ghRun() });

/**
 * One page of the code repository's pull requests, as `listUntilShort` asks for it.
 * @param given the listing to read
 * @param given.state the pull request state to read
 * @param given.fields the fields of each pull request
 */
export const pullPages = ({ state, fields }: { state: "open" | "closed"; fields: readonly ListedPullField[]; }) =>
  (limit: number, what: string) => hostRows().pullListingOf({ repo: codeRepo(), state, limit, fields, what, run: ghRun() });

/**
 * Reads the open issues and checks them against GitHub's own search index, refusing the whole read as partial when the two differ.
 * A query-based population must be checked against the search as well as its result, because an audit that counts only what its query could see reports a clean result regardless.
 * A mismatch is re-read once, since a live tracker moves between reads; the retry's result is named on stderr, and a second disagreement still refuses.
 */
export function fetchOpenIssuesChecked(): { issues: LabelledIssue[]; reportedCount: number; } {
  const issues = fetchOpenIssues();
  const reportedNumbers = fetchReportedOpenIssueNumbers();
  const first = openIssueSetSummary(issues.map((i) => i.number), reportedNumbers);
  if (first.agree) return { issues, reportedCount: reportedNumbers.length };
  return fetchOpenIssuesAgain(first);
}

/**
 * The second read after a disagreement: it is accepted only when it agrees with the search index, and then the first read's disagreement is named on stderr.
 * @param first the summary of the disagreeing first read
 */
function fetchOpenIssuesAgain(first: OpenIssueSetSummary): { issues: LabelledIssue[]; reportedCount: number; } {
  const retryIssues = fetchOpenIssues();
  const retryReportedNumbers = fetchReportedOpenIssueNumbers();
  const second = openIssueSetSummary(retryIssues.map((i) => i.number), retryReportedNumbers);
  if (!second.agree) throw bothReadsDisagreeError(second);
  process.stderr.write(`ready-label-audit: the first read disagreed with GitHub's search index -- `
    + `examined-only: ${first.onlyExamined.join(", ") || "none"}; search-only: `
    + `${first.onlyReported.join(", ") || "none"}. A live tracker moving between two reads is the `
    + `ordinary state; the second read agrees, so this is named here rather than counted as partial.\n`);
  return { issues: retryIssues, reportedCount: retryReportedNumbers.length };
}

/**
 * The refusal for two reads that both disagree with the search index.
 * @param second the summary of the second read
 */
function bothReadsDisagreeError(second: OpenIssueSetSummary): Error {
  return new Error(`ready-label-audit: examined open issues disagree with GitHub's search index on BOTH `
    + `reads -- refusing to audit a population that may have shrunk (or grown) for real, not merely `
    + `raced. Examined but not in search: ${second.onlyExamined.join(", ") || "none"}. In search but `
    + `not examined: ${second.onlyReported.join(", ") || "none"}.`);
}

/**
 * Reads every open issue's labels from the real board. Throws when `gh` fails or answers with an unknown shape, because a broken query must never read as an empty, clean sweep.
 */
export function fetchOpenIssues(): LabelledIssue[] {
  return fetchIssues({ state: "open", limit: 200 });
}

/**
 * Reads issues from the real board, at the given state. Throws when `gh` fails, answers with an unknown shape, or returns exactly `limit` rows, since a full page is a bounded listing and not an answer.
 * A missing state reads as neither open nor closed, and `closedDebris` never reports such a row as closed.
 * @param given the read to make
 * @param given.state the issue state to read
 * @param given.limit how many issues the first ask requests
 */
function fetchIssues({ state, limit = FIRST_ASK }: { state: "open" | "all"; limit?: number; }): (LabelledIssue & { state?: "OPEN" | "CLOSED"; })[] {
  const listed = listUntilShort({ first: limit, what: `${state} issues`, list: issuePages({ state, fields: ["number", "title", "labels", "state"] }) });
  return listed.map((obj: ListedIssue, index: number) => labelledIssueOf(obj, index));
}

/**
 * One listed issue as a checked row: a malformed entry is refused by its index, never guessed at.
 * @param obj the listed issue
 * @param index the entry's position in the listing
 */
function labelledIssueOf(obj: ListedIssue, index: number): LabelledIssue & { state?: "OPEN" | "CLOSED"; } {
  if (typeof obj.number !== "number" || typeof obj.title !== "string" || !Array.isArray(obj.labels)) {
    throw new Error(`ready-label-audit: entry ${index} is missing number/title/labels -- refusing to guess. `
      + `Got: ${JSON.stringify(obj).slice(0, 300)}`);
  }
  const state = obj.state === "OPEN" || obj.state === "CLOSED" ? obj.state : undefined;
  return state === undefined
    ? { number: obj.number, title: obj.title, labels: obj.labels }
    : { number: obj.number, title: obj.title, labels: obj.labels, state };
}

/**
 * Asks for more until the answer is short, the one walk behind every list in this file, so a fix reaches every call site. A list that is not checked for truncation goes quiet once its population passes the cap, while a guarded cap fails closed.
 * @template Row
 * @param given the list to walk
 * @param given.list asks for one page of `limit` rows, and is told `what`
 * @param given.what names the list in a refusal
 * @param given.first the size of the first page asked for
 * @param given.repo the repository a refusal names, the tracker's by default
 */
export function listUntilShort<Row>({ list, what, first = FIRST_ASK, repo = trackerRepo() }: {
        list: (limit: number, what: string) => { rows: Row[] } | { unreadable: string }; what: string;
        first?: number; repo?: string;
    }): Row[] {
  const maxAsks = asksToCeiling(first);
  for (let limit = first, asks = 1; ; limit = Math.min(limit * 2, MAX_ISSUE_FETCH), asks++) {
    const page = walkPage({ list, limit, asks, maxAsks, what, repo });
    if (page !== null) return page;
  }
}

/**
 * One step of `listUntilShort`: reads the page at `limit`. It returns the page when it is short, and null when the walk must ask for more.
 * @param given the step to take
 * @param given.list asks for one page of `limit` rows, and is told `what`
 * @param given.limit how many rows this page asks for
 * @param given.asks how many asks have been made, this one included
 * @param given.maxAsks the most asks the walk may make
 * @param given.what names the list in a refusal
 * @param given.repo the repository a refusal names
 */
function walkPage<Row>({ list, limit, asks, maxAsks, what, repo }: {
        list: (limit: number, what: string) => { rows: Row[] } | { unreadable: string }; limit: number; asks: number; maxAsks: number; what: string; repo: string;
    }): Row[] | null {
  if (asks > maxAsks) throw endlessWalkError({ what, asks });
  const { rows: page } = readRefusing(() => list(limit, what), `could not list ${what} from ${repo} -- refusing to guess.`);
  if (page.length < limit) return page;
  if (limit >= MAX_ISSUE_FETCH) throw lowerBoundError({ limit, what });
  return null;
}

/**
 * The refusal for a walk that has asked more times than the doubling allows.
 * @param given the walk's state
 * @param given.what names the list in the refusal
 * @param given.asks how many asks have been made, this one included
 */
function endlessWalkError({ what, asks }: { what: string; asks: number; }): Error {
  return new Error(`ready-label-audit: asked gh for ${what} ${asks - 1} times without `
    + `reaching either a short page or the ${MAX_ISSUE_FETCH} ceiling. That cannot happen `
    + `while the doubling and the ceiling check agree, so one of them has been changed -- `
    + `refusing to loop. A hang reports no count at all, which is worse than refusing.`);
}

/**
 * The refusal for a full page at the ceiling, which is a lower bound and never a total.
 * @param given the page
 * @param given.limit the size of the full page
 * @param given.what names the list in the refusal
 */
function lowerBoundError({ limit, what }: { limit: number; what: string; }): Error {
  return new Error(`ready-label-audit: gh returned exactly ${limit} ${what}, the ceiling this walk `
    + `will ask for. That is indistinguishable from a truncated result and the count is a LOWER `
    + `BOUND, not a total -- refusing to report it as one.`);
}

/**
 * A read of the code host, refused in this file's words. A read that throws is reported as `refusal` followed by its message, and an answer of the `{ unreadable }` shape is reported in its own words; neither falls through to an empty answer.
 * @template Answer
 * @param read the read to make
 * @param refusal the sentence that opens the error when the read fails
 */
export function readRefusing<Answer extends object>(read: () => Answer | { unreadable: string; }, refusal: string): Answer {
  const answer = readOrRefuse(read, refusal);
  if ("unreadable" in answer) throw new Error(`ready-label-audit: ${answer.unreadable}`);
  return answer;
}

/**
 * Runs `read`, and turns a throw into the refusal's error. Nothing else is caught here.
 * @template Answer
 * @param read the read to make
 * @param refusal the sentence that opens the error when the read fails
 */
function readOrRefuse<Answer extends object>(read: () => Answer | { unreadable: string; }, refusal: string): Answer | { unreadable: string; } {
  try {
    return read();
  } catch (cause) {
    throw new Error(`ready-label-audit: ${refusal} ${(cause as Error).message}`, { cause });
  }
}

/**
 * How many asks it takes to double from `first` to the ceiling, inclusive.
 * The ask count bounds the walk on its own, so a comparison changed to the wrong operator refuses instead of asking forever: a hang reports no count at all, which is worse than a refusal.
 * @param first the size of the first ask
 */
function asksToCeiling(first: number): number {
  return Math.ceil(Math.log2(MAX_ISSUE_FETCH / Math.max(first, 1))) + 1;
}

/**
 * The open issue numbers GitHub's search index reports, asked the same question a second way so that it can be compared with `fetchIssues`.
 * It is not the repository's `open_issues_count`, which counts pull requests too and would never match the issue count.
 * It returns the numbers, not a count, so a disagreement can name the row. It throws on any failure: an empty list would read as no issues being open.
 */
export function fetchReportedOpenIssueNumbers(): number[] {
  return readRefusing(() => hostRows().reportedOpenIssueNumbersOf({ repo: trackerRepo(), run: ghRun() }),
    `could not read GitHub's reported open-issue numbers -- refusing to guess whether the examined population is complete.`).numbers;
}

/**
 * Pure: do two sets of open-issue numbers agree, and if not, which numbers are in one and not the other?
 * The sets are compared by number, because two counts of 66 and 65 cannot say which row differs.
 * @param examined the open issue numbers this file read
 * @param reported the open issue numbers GitHub's search index reports
 */
function openIssueSetSummary(examined: number[], reported: number[]): OpenIssueSetSummary {
  const examinedSet = new Set(examined);
  const reportedSet = new Set(reported);
  const onlyExamined = examined.filter((n) => !reportedSet.has(n));
  const onlyReported = reported.filter((n) => !examinedSet.has(n));
  return { agree: onlyExamined.length === 0 && onlyReported.length === 0, onlyExamined, onlyReported };
}

export type ReadyRowWithBody = { number: number, title: string, labels: string[], body: string };

/**
 * Every open row carrying `ready`, with its body, which `fetchIssues` does not carry.
 * The read is a connection, so GitHub filters by label server-side, and `readRowsByLabel` refuses a population it cannot hold whole.
 * An entry with no `body` string throws: an empty body is a real fact (every section missing), while an absent key means the question was asked wrong, and reading it as empty would report a row unclaimable on a field nobody read.
 */
export function fetchReadyRowsWithBodies(): ReadyRowWithBody[] {
  const parsed = readLabelledRows({ what: "open ready rows with bodies", label: READY_LABEL, select: "number title body labels(first:50){nodes{name}}" })
    .map(asListJson);
  return parsed.map((entry: unknown, index: number) => readyRowWithBodyOf(entry, index));
}

/**
 * One entry of the ready-rows read as a row with its body, refused by its index when a field is missing.
 * @param entry the entry as the read returned it
 * @param index the entry's position in the read
 */
function readyRowWithBodyOf(entry: unknown, index: number): ReadyRowWithBody {
  const obj = (entry as { number?: unknown, title?: unknown, labels?: unknown, body?: unknown });
  if (!isReadyRowEntry(obj)) {
    throw new Error(`ready-label-audit: ready row entry ${index} is missing number/title/labels/body -- `
      + `refusing to guess. Got: ${JSON.stringify(entry).slice(0, 300)}`);
  }
  const labels = labelNamesOf(obj.number, obj.labels);
  return { number: obj.number, title: obj.title, labels, body: obj.body };
}

function isReadyRowEntry(candidate: { number?: unknown, title?: unknown, labels?: unknown, body?: unknown }): candidate is { number: number; title: string; labels: unknown[]; body: string } {
  return typeof candidate.number === "number"
    && typeof candidate.title === "string" && Array.isArray(candidate.labels) && typeof candidate.body === "string";
}

/**
 * The name of each label of a ready row, refused when a label has none.
 * @param number the row's issue number, named in the refusal
 * @param labels the labels as read
 */
function labelNamesOf(number: number, labels: unknown[]): string[] {
  return labels.map((label: unknown) => {
    const name = (label as { name?: unknown })?.name;
    if (typeof name !== "string") {
      throw new Error(`ready-label-audit: issue #${number} has a label with no name -- refusing to `
        + `guess. Got: ${JSON.stringify(label)}`);
    }
    return name;
  });
}

/**
 * The open rows of the tracker carrying `label`, thrown as this file's refusal when they cannot be read.
 * @param given the label to read and the field selection
 * @param given.what names the read in a refusal
 * @param given.label the label the rows carry
 * @param given.select the GraphQL selection of each row
 */
export function readLabelledRows({ what, label, select }: { what: string; label: string; select: string; }): any[] {
  try {
    return readRowsByLabel({ label, state: "OPEN", select, repo: trackerRepo(), run: ghRun() });
  } catch (cause) {
    throw new Error(`ready-label-audit: could not list ${what} from ${trackerRepo()} -- refusing to guess. ${(cause as Error).message}`, { cause });
  }
}

/** Every issue, open and closed, in one call. `mutexViolations` keeps reading only the open ones. */
export function fetchAllIssues(): (LabelledIssue & { state?: "OPEN" | "CLOSED"; })[] {
  return fetchIssues({ state: "all" });
}

export type ClosedIssue = { number: number, title: string, closedAt: string, stateReason: string | null };

/**
 * Every issue closed `COMPLETED` -- `stateReason`, never bare `state`, because a row closed
 * `NOT_PLANNED` is a decision this check has nothing to say about.
 */
export function fetchClosedCompletedIssues(): ClosedIssue[] {
  const parsed = listUntilShort({ what: "closed issues", list: issuePages({ state: "closed", fields: ["number", "title", "closedAt", "stateReason"] }) });
  return parsed.map((i) =>
    ({ number: i.number as number, title: i.title as string, closedAt: i.closedAt as string, stateReason: i.stateReason ?? null }));
}

/**
 * Runs `read` with `scope` active, then restores the scope that was active before.
 * @template T
 * @param scope the tracker the read is about
 * @param read the read to run
 * @returns what `read` returns
 */
export function inScope<T>(scope: AuditScope, read: () => T): T {
  const outer = swapActiveScope(scope);
  try {
    return read();
  } finally {
    activeScope = outer;
  }
}

/**
 * Makes `scope` the active one, and returns the scope it replaces.
 * @param scope the scope to make active
 */
function swapActiveScope(scope: AuditScope): AuditScope | null {
  const outer = activeScope;
  activeScope = scope;
  return outer;
}
