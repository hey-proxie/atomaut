// A leaf of ticket mode, run by no command: whether a worker's declared wait is over, and what the board tells it when it is (A11-245). PURE. All items finished: the wait is finished. Any item failed: the wait is failed at once, with the others still
// pending. Otherwise it is pending. An item the board could not read counts as pending, so a flaky read never wakes a worker with a false alarm.
import { ciLine } from "./ci-run-judge.ts";
import { type Reading, type Wait, askCut, failedWord, heldWords, oneLine, subjectOf } from "./wait-types.ts";

/** Where a wait stands, with the words for the prompt: `lines` has one per item (the failures first, then the rest), `reason` is the first failure's, and `ended` the items that are over, which a repeat guard compares a new declaration to. */
export type Verdict =
  | Readonly<{ outcome: "pending"; lines: readonly string[]; ended: readonly Wait[] }>
  | Readonly<{ outcome: "finished"; lines: readonly string[]; ended: readonly Wait[] }>
  | Readonly<{ outcome: "failed"; reason: string; lines: readonly string[]; ended: readonly Wait[]; stuck?: readonly string[] }>;

/** Where the wait stands, given the latest reading of every item. An empty list is pending: a wait with no items was never declared. A stuck run is not among the `ended`: it goes on, so declared again it is an ordinary wait and its end is still news (HEY-264). PURE. */
export function judgeWaits(readings: readonly Reading[]): Verdict {
  const failed = readings.filter((reading) => reading.status === "failed");
  const ended = readings.filter((reading) => (reading.status === "finished" || reading.status === "failed") && stuckOf(reading) === null).map((reading) => reading.wait);
  const stuck = readings.map(stuckOf).filter((key) => key !== null);
  if (failed.length > 0) {
    const lines = [...failed, ...readings.filter((reading) => reading.status !== "failed")].map(lineOf);
    return { outcome: "failed", reason: lineOf(failed[0]), lines, ended, ...(stuck.length === 0 ? {} : { stuck }) };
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

/** What a reading says in a sentence for the worker: what happened to the item, with the results location, the conclusion or the reason. PURE. */
export function lineOf(reading: Reading): string {
  const subject = subjectOf(reading.wait);
  if (reading.status === "unreadable") return `${subject}: the board could not read it (${reading.why})`;
  if ("job" in reading) return jobLine(subject, reading);
  if ("run" in reading) return ciLine(subject, { run: reading.run, status: reading.status, facts: reading.facts ?? { what: "run" } });
  if ("pull" in reading) return pullLine(subject, reading);
  if ("held" in reading) return leaseLine(subject, reading);
  if ("result" in reading) return resultLine(subject, reading);
  return stateLine(subject, reading);
}

/**
 * What a fleet job reading says: done with its results location, failed with its reason, or the state it is in with its pages. PURE.
 * @param subject the wait's subject, as the sentence opens with it
 * @param reading the job reading
 * @returns the sentence
 */
function jobLine(subject: string, reading: Extract<Reading, { job: unknown }>): string {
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
function pullLine(subject: string, reading: Extract<Reading, { pull: unknown }>): string {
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
function leaseLine(subject: string, reading: Extract<Reading, { held: unknown }>): string {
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
function resultLine(subject: string, reading: Extract<Reading, { result: unknown }>): string {
  return reading.result === null ? `${subject} has not answered yet` : `the person's session answered "${askCut(reading.wait.ask)}": ${oneLine(reading.result)}`;
}

/**
 * What a ticket's state reading says: done, failed with its state's word, or not done with the state named. PURE.
 * @param subject the wait's subject, as the sentence opens with it
 * @param reading the state reading
 * @returns the sentence
 */
function stateLine(subject: string, reading: Extract<Reading, { stateType: string }>): string {
  return `${subject} is ${reading.status === "finished" ? "done" : reading.status === "failed" ? failedWord(reading.stateType) : `not done (${reading.stateType})`}`;
}

/** The latest completed reading of a note's declared wait: what it judged, when the read STARTED (a reading must have started at or after a deadline to say what was pending then), and the card's line for it. */
export type Judged = Readonly<{ verdict: Verdict; readAt: number; text: string }>;
