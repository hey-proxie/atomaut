import { boxLine } from "./box-wait.ts";
import { ciLine } from "./ci-run-judge.ts";
import type { Reading } from "./index.types.ts";
import { askCut, failedWord, heldWords, oneLine, subjectOf } from "./wait-types.ts";
import type { HeldRead, JobRead, PullRead, ResultRead, StateRead, Verdict } from "./wait-verdict.types.ts";

/**
 * Where the wait stands, given the latest reading of every item. An empty list is pending: a wait with no items was never declared. A stuck run is not among the `ended`: it goes on, so declared again it is an ordinary wait and its end is still news. An item the board could not read counts as pending, so a flaky read never wakes a worker with a false alarm. PURE.
 * @param readings the latest reading of each item of the wait
 */
export function judgeWaits(readings: readonly Reading[]): Verdict {
  const failed = readings.filter((reading) => reading.status === "failed");
  const ended = readings.filter((reading) => (reading.status === "finished" || reading.status === "failed") && stuckOf(reading) === null).map((reading) => reading.wait);
  const stuck = readings.map(stuckOf).filter((key) => key !== null);
  if (failed.length > 0) {
    const lines = [...failed, ...readings.filter((reading) => reading.status !== "failed")].map(lineOf);
    return { outcome: "failed", reason: lineOf(failed[0]), lines, ended, ...(stuck.length > 0 && { stuck }) };
  }
  if (readings.length > 0 && readings.every((reading) => reading.status === "finished")) return { outcome: "finished", lines: readings.map(lineOf), ended };
  return { outcome: "pending", lines: readings.filter((reading) => reading.status !== "finished").map(lineOf), ended };
}

/**
 * The key of the stuck run a reading says of, or null when it says of none.
 * @param reading one item as last read
 * @returns the key
 */
const stuckOf = (reading: Reading): string | null => ("facts" in reading && reading.facts?.what === "stuck" ? reading.facts.key : null);

/**
 * What a reading says in a sentence for the worker: what happened to the item, with the results location, the conclusion or the reason. PURE.
 * @param reading one item as last read
 * @returns the sentence
 */
export function lineOf(reading: Reading): string {
  const subject = subjectOf(reading.wait);
  if (reading.status === "unreadable") return `${subject}: the board could not read it (${reading.why})`;
  if ("job" in reading) return jobLine(subject, reading);
  if ("run" in reading) return ciLine(subject, reading);
  if ("pull" in reading) return pullLine(subject, reading);
  if ("held" in reading) return leaseLine(subject, reading);
  if ("rows" in reading) return boxLine(subject, reading);
  if ("result" in reading) return resultLine(subject, reading);
  if ("holder" in reading) return reading.holder === null ? `${subject} is yours again` : `${subject} is with ${reading.holder}`;
  return stateLine(subject, reading);
}

/**
 * What a fleet job reading says: done with its results location, failed with its reason, or the state it is in with its pages. PURE.
 * @param subject the wait's subject, as the sentence opens with it
 * @param reading the job reading
 * @returns the sentence
 */
function jobLine(subject: string, reading: Extract<Reading, JobRead>): string {
  const { job } = reading;
  if (reading.status === "finished") return `${subject} is done${job.results === null ? "" : `; its results are at ${job.results} (fleet job fetch ${reading.wait.id} --to <dir> copies them)`}`;
  if (reading.status === "failed") return `${subject} ${job.state === "cancelled" ? "was cancelled" : "failed"}: ${job.reason}`;
  return `${subject} is ${job.state}${job.progress === null ? "" : `, ${job.progress.done} of ${job.progress.total} pages`}`;
}

/**
 * What a pull request reading says: merged, closed without merging, reviewed on its current head, or still open. PURE.
 * @param subject the wait's subject, as the sentence opens with it
 * @param reading the pull request reading
 * @returns the sentence
 */
function pullLine(subject: string, reading: Extract<Reading, PullRead>): string {
  const { pull } = reading;
  if (pull.state === "MERGED") return `${subject} was merged`;
  if (pull.state === "CLOSED") return `${subject} was closed without merging`;
  if (pull.review !== null) return `${subject} has ${pull.review === "APPROVED" ? "an approving review" : "a review asking for changes"} on its current head`;
  return `${subject} is still open${reading.wait.until === "reviewed" ? " and has no review on its current head" : ""}`;
}

/**
 * What a lease reading says: that nothing is held (`no fleet lease is held by A11-794`, `the fleet is free`), or what is. PURE.
 * @param subject the wait's subject, as the sentence opens with it
 * @param reading the lease reading
 * @returns the sentence
 */
function leaseLine(subject: string, reading: Extract<Reading, HeldRead>): string {
  const { wait } = reading;
  if (reading.status === "finished") return wait.kind === "fleetLease" ? `no fleet lease is held by ${wait.name}` : "the fleet is free: no capture or maintain lease is held";
  return `${subject} is not over: ${heldWords(reading.held)}`;
}

/**
 * What a session's answer reading says: not answered yet, or what the person's session answered. PURE.
 * @param subject the wait's subject, as the sentence opens with it
 * @param reading the answer reading
 * @returns the sentence
 */
function resultLine(subject: string, reading: Extract<Reading, ResultRead>): string {
  return reading.result === null ? `${subject} has not answered yet` : `the person's session answered "${askCut(reading.wait.ask)}": ${oneLine(reading.result)}`;
}

/**
 * What a ticket's state reading says: the pull request that ended its wait, done, failed with its state's word, or what has not happened yet with the state named. PURE.
 * @param subject the wait's subject, as the sentence opens with it
 * @param reading the state reading
 * @returns the sentence
 */
function stateLine(subject: string, reading: Extract<Reading, StateRead>): string {
  if (reading.endedBy !== undefined) return `${subject} has ${reading.endedBy.state === "open" ? "opened" : "merged"} a pull request: ${reading.endedBy.url}`;
  if (reading.status === "finished") return `${subject} is done`;
  if (reading.status === "failed") return `${subject} is ${failedWord(reading.stateType)}`;
  const { until } = reading.wait;
  return until === "done" ? `${subject} is not done (${reading.stateType})` : `${subject} has not ${until} a pull request yet (${reading.stateType})`;
}

