// A leaf of ticket mode, run by no command: the words the card shows for a run that waits, and the rounding of the time left (A11-245, folding in A11-236). PURE. The board builds the text at each poll and stores it on the note, so the view needs no
// clock: `Waiting on fleet job 123 (4 of 6 pages, about 20 min)`, never Stalled.
import { type Progress, type Reading, type Wait, failedWord, heldWords, readsFleetClient, subjectOf } from "./wait-types.ts";

const MINUTE_MS = 60_000;
/** The time left is rounded to this many minutes, and to whole hours from {@link MINUTES_PER_HOUR} on. */
const ROUND_TO_MINUTES = 5;
const MINUTES_PER_HOUR = 60;

const countOf = ({ done, total }: Progress, unit: string): string => `${done} of ${total} ${unit}`;

/** What a board that cannot start the job service's client is told to change. */
export const FLEET_COMMAND_HINT = "set tickets.fleetCommand to the job service's client";

/** Whether an unreadable reading's reason, `why` (of a fleet job), is a failure to start the program (`spawn <program> ENOENT`), which only a setting mends. PURE. */
export const isSpawnFailure = (why: string): boolean => /\bspawn\b.*\b(?:ENOENT|EACCES)\b/.test(why);

/** An item as the card spells it: its subject, then its detail in brackets. */
const itemOf = (reading: Reading, now: number): string => `${subjectOf(reading.wait)} (${detailOf(reading, now)})`;

/** A reading of an item that could not be read: the board says why in brackets. */
type UnreadableReading = Extract<Reading, { status: "unreadable"; }>;

/** A reading of a fleet job: its state, progress and estimated finish. */
type JobReading = Extract<Reading, { job: object; }>;

/** A reading of a CI run: its status, conclusion and job count. */
type RunReading = Extract<Reading, { run: object; }>;

/** A reading of a pull request: its state and the review on its head. */
type PullReading = Extract<Reading, { pull: object; }>;

/** What a reading says in brackets after its item. PURE. */
function detailOf(reading: Reading, now: number): string {
  if (reading.status === "unreadable") return unreadableDetail(reading);
  if ("job" in reading) return jobDetail(reading, now);
  if ("run" in reading) return runDetail(reading);
  if ("pull" in reading) return pullDetail(reading);
  if ("held" in reading) return reading.status === "finished" ? (reading.wait.kind === "fleetLease" ? "no longer held" : "free") : heldWords(reading.held);
  if ("result" in reading) return reading.result === null ? "asked, no answer yet" : "answered";
  return reading.status === "finished" ? "done" : reading.status === "failed" ? failedWord(reading.stateType) : reading.stateType;
}

/**
 * The unreadable reading's detail: why it could not be read, and the fleet command's hint when a fleet job's program
 * could not be spawned (only a setting mends that).
 * @param reading the reading that could not be read
 */
function unreadableDetail(reading: UnreadableReading): string {
  return `could not read it: ${reading.why}${readsFleetClient(reading.wait) && isSpawnFailure(reading.why) ? `: ${FLEET_COMMAND_HINT}` : ""}`;
}

/**
 * The fleet job's detail: done, the failure's state and reason, or the pages and the estimated time left.
 * @param reading the reading of the fleet job
 * @param now the board's clock, to round the time left
 */
function jobDetail(reading: JobReading, now: number): string {
  const { job } = reading;
  if (reading.status === "finished") return "done";
  if (reading.status === "failed") return `${job.state}: ${job.reason}`;
  const eta = job.estimatedFinish === null ? null : roundedEta(job.estimatedFinish - now);
  return [job.progress === null ? job.state : countOf(job.progress, "pages"), eta].filter((part) => part !== null).join(", ");
}

/**
 * The CI run's detail: its conclusion when completed, else queued or running and the jobs' progress.
 * @param reading the reading of the CI run
 */
function runDetail(reading: RunReading): string {
  const { run } = reading;
  if (run.status === "completed") return run.conclusion ?? "completed";
  return [run.status === "queued" ? "queued" : "running", run.jobs === null ? null : countOf(run.jobs, "jobs")].filter((part) => part !== null).join(", ");
}

/**
 * The pull request's detail: merged, closed without merging, the review on its head, or open and reviewed or not.
 * @param reading the reading of the pull request
 */
function pullDetail(reading: PullReading): string {
  const { pull } = reading;
  if (pull.state === "MERGED") return "merged";
  if (pull.state === "CLOSED") return "closed without merging";
  if (pull.review !== null) return pull.review === "APPROVED" ? "approved" : "changes requested";
  return reading.wait.until === "reviewed" ? "open, not reviewed yet" : "open";
}

/** The time left, rounded so the text changes rarely: to 5 minutes, at least 5, and to whole hours from an hour on. `null` when nothing is left. PURE. */
export function roundedEta(remainingMs: number): string | null {
  if (!(remainingMs > 0)) return null;
  const minutes = remainingMs / MINUTE_MS;
  const fiveMinutes = Math.max(ROUND_TO_MINUTES, Math.round(minutes / ROUND_TO_MINUTES) * ROUND_TO_MINUTES);
  return fiveMinutes < MINUTES_PER_HOUR ? `about ${fiveMinutes} min` : `about ${Math.max(1, Math.round(minutes / MINUTES_PER_HOUR))} h`;
}

/** The card's line for a run waiting on declared events, from the latest reading of each: `Waiting on fleet job fj-1 (done); CI run a11ign/x#9 (running, 3 of 5 jobs)`. PURE. */
export function waitText(readings: readonly Reading[], now: number): string {
  if (readings.length === 0) return "Waiting";
  return `Waiting on ${readings.map((reading) => itemOf(reading, now)).join("; ")}`;
}

/** The card's line for a run that has declared a wait and has not been read yet, from the declaration alone: `Waiting on fleet job fj-1; CI run a11ign/x#9`. PURE. */
export const pendingText = (waits: readonly Wait[]): string => `Waiting on ${waits.map(subjectOf).join("; ")}`;
