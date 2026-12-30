/**
 * The walk that asks GitHub for every page of a list, refusing a partial answer, and the pages of issues and pull requests it is asked over.
 */
import { withoutNulls } from "../../lib/received.ts";
import type { RowsRun } from "../../plugins/contracts/code-host-rows/record-shapes.types.ts";
import type { ListedPage } from "../../plugins/contracts/code-host-rows-audit.types.ts";
import { rows as hostRows } from "../../plugins/rows.ts";
import { codeRepository, trackerRepository } from "./audit-scope.ts";
import type { EndlessWalkFacts, IssuePageRequest, ListWalk, LowerBoundFacts, PullPageRequest, ReadAnswer, RefusableRead, WalkStep } from "./page-walk.types.ts";

/** The code host's runner for every GitHub read of the audit, built when a read is made. */
export const ghRun = (): RowsRun => hostRows().runnerWith({ withoutGitEnv: true });

/**
 * The most this walk will ask for before refusing to call a full page a total. A ceiling rather than a cap: reaching it is reported as a lower bound, never as an answer.
 */
const MAX_ISSUE_FETCH = 8000;

/**
 * Where a walk starts asking. Only a short page ends the walk, so this number changes the cost of the walk, never its answer.
 */
export const FIRST_ASK = 500;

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
