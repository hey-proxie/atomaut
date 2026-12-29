/**
 * How the audit reads its tracker: the scope its checks run in, the walk that asks GitHub for every page, and the open-row reads that every check starts from.
 */
import { READY_LABEL } from "../claims/claim-labels.ts";
import { withoutNulls } from "../lib/received.ts";
import type { SelectedRow } from "../plugins/contracts/code-host-rows/answer-shapes.types.ts";
import type { RowsRun } from "../plugins/contracts/code-host-rows/record-shapes.types.ts";
import type { ListedIssue, ListedPage } from "../plugins/contracts/code-host-rows-audit.types.ts";
import { rows as hostRows } from "../plugins/rows.ts";
import { REPO } from "../project/project-identity.ts";
import { readRowsByLabel } from "../ticket-port/rows-by-label.ts";
import { asListJson } from "../ticket-port/rows-since.ts";
import type { ClosedIssue, LabelledIssue, ReadyRowWithBody } from "./index.types.ts";
import type { ActiveScopeBox, AuditScope, CheckedRowEntry, EndlessWalkFacts, IssueListRequest, IssuePageRequest, LabelledRowsRead, ListWalk, LowerBoundFacts, NamedLabelEntry, OpenIssueRead, OpenIssueSetSummary, PullPageRequest, ReadAnswer, RefusableRead, ScopedRead, StatedIssue, UncheckedRowEntry, WalkStep } from "./tracker-walk.types.ts";

/** The code host's runner for every GitHub read of this file, built when a read is made. */
export const ghRun = (): RowsRun => hostRows().runnerWith({ withoutGitEnv: true });

/**
 * The tracker the checks are about, and the code repository its pull requests are read from.
 * A module-level scope and not a parameter on every reader, because the checks are zero-argument closures in `CHECKS`; with no scope set, the readers use `REPO`.
 */
const activeScope: ActiveScopeBox = { current: null };

/** The repository the active tracker's issues are read from. */
export const trackerRepository = (): string => activeScope.current?.repo ?? REPO;

/** The repository the active tracker's pull requests are read from. */
export const codeRepository = (): string => activeScope.current?.codeRepo ?? REPO;

/**
 * A row as a reader of two trackers must name it: `#7` for the primary project's, `agent-org#7` for a keyed tracker's, because both trackers have a row 7.
 * @param number the row's issue number
 * @returns the row's name for the active tracker
 */
export const rowName = (number: number): string => (activeScope.current === null || activeScope.current.key === "" ? `#${number}` : `${activeScope.current.key}#${number}`);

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
export const issuePages = ({ state, fields, milestone }: IssuePageRequest) =>
  (limit: number, what: string) => presentRows(hostRows().issueListingOf({ repo: trackerRepository(), state, limit, fields, what, ...(milestone !== undefined && { milestone }), run: ghRun() }), ["body", "closedAt", "stateReason", "blockedBy"]);

/**
 * One page of the code repository's pull requests, as `listUntilShort` asks for it.
 * @param given the listing to read
 * @param given.state the pull request state to read
 * @param given.fields the fields of each pull request
 */
export const pullPages = ({ state, fields }: PullPageRequest) =>
  (limit: number, what: string) => presentRows(hostRows().pullListingOf({ repo: codeRepository(), state, limit, fields, what, run: ghRun() }), ["body", "mergedAt"]);

/**
 * A listing's page with each field a host of code host contract 5.11 answers `null` left out, as 5.12 words it.
 * @param page the page as the host answered it
 * @param fields the fields 5.11 could answer `null`
 */
const presentRows = <Row extends object>(page: ListedPage<Row>, fields: readonly (keyof Row)[]): ListedPage<Row> => ("rows" in page ? { rows: page.rows.map((row) => withoutNulls(row, fields)) } : page);

/**
 * Reads the open issues and checks them against GitHub's own search index, refusing the whole read as partial when the two differ.
 * A query-based population must be checked against the search as well as its result, because an audit that counts only what its query could see reports a clean result regardless.
 * A mismatch is re-read once, since a live tracker moves between reads; the retry's result is named on stderr, and a second disagreement still refuses.
 */
export function fetchOpenIssuesChecked(): OpenIssueRead {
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
function fetchOpenIssuesAgain(first: OpenIssueSetSummary): OpenIssueRead {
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
function fetchIssues({ state, limit = FIRST_ASK }: IssueListRequest): StatedIssue[] {
  const listed = listUntilShort({ first: limit, what: `${state} issues`, list: issuePages({ state, fields: ["number", "title", "labels", "state"] }) });
  return listed.map((object: ListedIssue, index: number) => labelledIssueOf(object, index));
}

/**
 * One listed issue as a checked row: a malformed entry is refused by its index, never guessed at.
 * @param object the listed issue
 * @param index the entry's position in the listing
 */
function labelledIssueOf(object: ListedIssue, index: number): StatedIssue {
  if (typeof object.number !== "number" || typeof object.title !== "string" || !Array.isArray(object.labels)) {
    throw new TypeError(`ready-label-audit: entry ${index} is missing number/title/labels -- refusing to guess. `
      + `Got: ${JSON.stringify(object).slice(0, 300)}`);
  }
  const state = object.state === "OPEN" || object.state === "CLOSED" ? object.state : undefined;
  return state === undefined
    ? { number: object.number, title: object.title, labels: object.labels }
    : { number: object.number, title: object.title, labels: object.labels, state };
}

/**
 * Asks for more until the answer is short, the one walk behind every list in this file, so a fix reaches every call site. A list that is not checked for truncation goes quiet once its population passes the cap, while a guarded cap fails closed.
 * @template Row
 * @param given the list to walk
 * @param given.list asks for one page of `limit` rows, and is told `what`
 * @param given.what names the list in a refusal
 * @param given.first the size of the first page asked for
 * @param given.repository the repository a refusal names, the tracker's by default
 */
export function listUntilShort<Row>({ list, what, first = FIRST_ASK, repository = trackerRepository() }: ListWalk<Row>): Row[] {
  const maxAsks = asksToCeiling(first);
  for (let limit = first, asks = 1; ; limit = Math.min(limit * 2, MAX_ISSUE_FETCH), asks++) {
    const page = walkPage({ list, limit, asks, maxAsks, what, repository });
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
 * @param given.repository the repository a refusal names
 */
function walkPage<Row>({ list, limit, asks, maxAsks, what, repository }: WalkStep<Row>): Row[] | null {
  if (asks > maxAsks) throw endlessWalkError({ what, asks });
  const { rows: page } = readRefusing(() => list(limit, what), `could not list ${what} from ${repository} -- refusing to guess.`);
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
function endlessWalkError({ what, asks }: EndlessWalkFacts): Error {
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
function lowerBoundError({ limit, what }: LowerBoundFacts): Error {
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
export function readRefusing<Answer extends object>(read: RefusableRead<Answer>, refusal: string): Answer {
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
function readOrRefuse<Answer extends object>(read: RefusableRead<Answer>, refusal: string): ReadAnswer<Answer> {
  try {
    return read();
  } catch (error) {
    throw new Error(`ready-label-audit: ${refusal} ${(error as Error).message}`, { cause: error });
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
  return readRefusing(() => hostRows().reportedOpenIssueNumbersOf({ repo: trackerRepository(), run: ghRun() }),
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
  const object = (entry as UncheckedRowEntry);
  if (!isReadyRowEntry(object)) {
    throw new Error(`ready-label-audit: ready row entry ${index} is missing number/title/labels/body -- `
      + `refusing to guess. Got: ${JSON.stringify(entry).slice(0, 300)}`);
  }
  const labels = labelNamesOf(object.number, object.labels);
  return { number: object.number, title: object.title, labels, body: object.body };
}

function isReadyRowEntry(candidate: UncheckedRowEntry): candidate is CheckedRowEntry {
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
    const name = (label as NamedLabelEntry)?.name;
    if (typeof name !== "string") {
      throw new TypeError(`ready-label-audit: issue #${number} has a label with no name -- refusing to `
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
export function readLabelledRows({ what, label, select }: LabelledRowsRead): SelectedRow[] {
  try {
    return readRowsByLabel({ label, state: "OPEN", select, repo: trackerRepository(), run: ghRun() });
  } catch (error) {
    throw new Error(`ready-label-audit: could not list ${what} from ${trackerRepository()} -- refusing to guess. ${(error as Error).message}`, { cause: error });
  }
}

/** Every issue, open and closed, in one call. `mutexViolations` keeps reading only the open ones. */
export function fetchAllIssues(): StatedIssue[] {
  return fetchIssues({ state: "all" });
}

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
export function inScope<T>(scope: AuditScope, read: ScopedRead<T>): T {
  const outer = swapActiveScope(scope);
  try {
    return read();
  } finally {
    activeScope.current = outer;
  }
}

/**
 * Makes `scope` the active one, and returns the scope it replaces.
 * @param scope the scope to make active
 */
function swapActiveScope(scope: AuditScope): AuditScope | null {
  const outer = activeScope.current;
  activeScope.current = scope;
  return outer;
}
