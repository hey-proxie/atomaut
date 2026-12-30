/**
 * The row and review answers of a code host as core reads them: a field there is nothing for is left out. A plugin built before the row contracts named these fields answers `null` in them, as GitHub does, and it is left
 * out here, where the answer is received. A field a contract types `| null` is one every answer carries, and is not touched.
 */
import { withoutNulls } from "../../lib/received.ts";
import type { AnswerFields, Present } from "./code-host-answers.types.ts";

/** The fields of a row, or of a pull request's view, that are left out where there is nothing. */
const ROW_KEYS = ["closedAt", "mergedAt", "author", "mergeCommit", "stateReason", "reviewDecision"] as const;
/** The same for an entry of a list a row holds: a comment's writer, and what a check that has not finished does not give. */
const ENTRY_KEYS = ["author", "conclusion", "completedAt", "detailsUrl"] as const;

const isObject = (answered: unknown): answered is AnswerFields => typeof answered === "object" && answered !== null && !Array.isArray(answered);

const eachOf = (present: Present) => (answered: unknown): unknown => (Array.isArray(answered) ? answered.map((one) => present(one)) : answered);

const without = (keys: readonly string[]) => (answered: unknown): unknown => (isObject(answered) ? withoutNulls(answered, keys) : answered);

/** `answered` with the field `name`, where it has one, passed through `present`. */
const within = (answered: unknown, name: string, present: Present): unknown => (isObject(answered) && answered[name] !== undefined ? { ...answered, [name]: present(answered[name]) } : answered);

const comment = without(["author"]);
const entry = without(ENTRY_KEYS);
const releaseJob = without(["conclusion"]);
const release = without(["body"]);

/** `answered`, a comment list as `gh` prints it or as a connection holds it. */
const comments = (answered: unknown): unknown => (Array.isArray(answered) ? answered.map((one) => comment(one)) : within(answered, "nodes", eachOf(comment)));

const roadmapNode = (answered: unknown): unknown => within(without(["parent"])(answered), "parent", roadmapNode);

const roadmapFacts = (answered: unknown): unknown => (isObject(answered) ? Object.fromEntries(Object.entries(answered).map(([name, node]) => [name, roadmapNode(node)])) : answered);

const newestComments = (answered: unknown): unknown => (answered instanceof Map ? new Map([...answered].map(([number, held]) => [number, comments(held)])) : answered);

/**
 * A review state with its view and the view's reviews.
 * @param answered the state as the host answered it
 */
export function presentedReviewState(answered: unknown): unknown {
  return within(answered, "view", (view) => within(presentedRow(view), "reviews", eachOf(comment)));
}

/** `answered`, a list a row holds, as `gh` prints it or as a connection holds it; what is neither is answered as it is. */
const listed = (answered: unknown): unknown => (Array.isArray(answered) ? answered.map((one) => entry(one)) : within(answered, "nodes", eachOf(entry)));

/**
 * One row, or one pull request's view, with the entries of each list it holds: its comments, its checks.
 * @param answered the row as the host answered it
 */
export function presentedRow(answered: unknown): unknown {
  const row = without(ROW_KEYS)(answered);
  return isObject(row) ? Object.fromEntries(Object.entries(row).map(([name, value]) => [name, listed(value)])) : row;
}

const rows = eachOf(presentedRow);

/** How the answer of each row operation that has such a field is received. */
export const ROW_ANSWERS: Readonly<Record<string, Present>> = {
  readRowsByLabel: rows, readRowsSince: rows, readMergedPullRequests: rows, rowsListedIn: rows, pullsListedIn: rows, pullsListedForStop: rows, openRowsOf: rows,
  sharedFailureRowsOf: rows,
  parsePage: (page) => within(page, "nodes", rows), pullRequestFieldsOf: presentedRow, titleAndCommentsOf: presentedRow, releaseJobsOf: eachOf(releaseJob), releasesOf: eachOf(release),
  newestCommentsOf: newestComments, roadmapFactsOf: roadmapFacts,
};

/** The same for the operations that answer a promise. */
export const ASYNC_ROW_ANSWERS: Readonly<Record<string, Present>> = { readRowsSinceAsync: rows, openPullChecksAsync: rows, issueCommentsAsync: eachOf(comment) };
