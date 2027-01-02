// @ts-check
/**
 * The hold after repeated removals from the merge queue, in words: which tests it is about and what ends it, said the same on the card, in the held list and by `release_pr` (HEY-693). PURE.
 */
import type { QueueHead } from "../board-view/queue-head.types.ts";

/** How many tests a line names before it counts the rest, so that the card stays one line. */
const NAMED = 3;

/** What ends the hold, as a person is told to do it. */
export const WAYS_OUT = "push to it, or end the hold with `release_pr` and a reason";

/** A test's `name` without the module or path the runner prints with it. PURE. */
const shortName = (name: string): string => name.replace(/ \([\w.]+\)$/, "").replace(/^\S+\.py::/, "");

const unique = (words: readonly string[]): string[] => [...new Set(words)];

const listed = (words: readonly string[]): string => (words.length > NAMED ? `${words.slice(0, NAMED).join(", ")}, and ${words.length - NAMED} more` : words.join(", "));

/**
 * The card's line of a pull request held after `count` removals, and what is wrong with the hold when something is. PURE.
 * @param count how many removals for failed checks there were
 * @param record what the board recorded of what failed
 * @param trouble what is wrong with the hold, if anything
 */
export function heldNote(count: number, record: Pick<QueueHead, "tests" | "jobs">, trouble?: string): string {
  const removed = `removed from the merge queue ${count} times${byFailed(record)}`;
  return trouble === undefined ? `Held: ${removed}. To go on, ${WAYS_OUT}.` : `${removed}, and ${trouble}`;
}

/** ", by <what failed>" of `record`, or nothing when that is not known. PURE. */
export function byFailed(record: Pick<QueueHead, "tests" | "jobs">): string {
  const words = failedWords(record);
  return words === "" ? "" : `, by ${words}`;
}

/**
 * What failed in the removals of `record`: the tests by their short names, then their jobs in parentheses; a job whose log names no test stands in place of them. Empty when the record knows neither. PURE.
 * @param record the tests and jobs the board recorded for the head
 * @param record.tests the failed tests of the counted removals
 * @param record.jobs the failed jobs of the newest removal
 */
export function failedWords({ tests = [], jobs = [] }: Pick<QueueHead, "tests" | "jobs">): string {
  const named = tests.filter((test) => test.name !== undefined);
  if (named.length === 0) return listed(unique(tests.length === 0 ? jobs : tests.map(({ job }) => job)));
  const inJobs = unique(named.map(({ job }) => job));
  const unnamed = tests.map(({ job }) => job).filter((job) => !inJobs.includes(job));
  return listed(unique([...named.map(({ name = "" }) => shortName(name)), ...unnamed])) + ` (${inJobs.join(", ")})`;
}

/**
 * The record of the hold after removals on a pull request, by the card of its run (a person's hold stands over it), or undefined when the card has none. PURE.
 * @param card what the run records of the pull request
 */
export function removalHold(card: QueueHead | undefined): QueueHead | undefined {
  const record = card?.holding?.before ?? card;
  return record?.step === "held" ? record : undefined;
}
