/** What the report prints: a line per finding, and one summary line per check whether or not it found anything. */
import type { ConflictFinding, ExamineResult, FindingSinks, PrFinding } from "../queue-stalled.types.ts";

export function printSummary(sinks: FindingSinks) {
  if (sinks.stalled.length === 0) {
    console.log("QUEUE: nothing stalled -- every armed, green PR merges cleanly against origin/main.");
  } else {
    console.log(`QUEUE: ${sinks.stalled.length} stalled: ${sinks.stalled.join(" ")}`);
  }
  console.log(supersededLine(sinks.superseded));
  console.log(neverScheduledLine(sinks.neverScheduled));
}

/**
 * Prints one PR's lines and records it in the sinks. It is kept out of `main` so `main` stays under the repo's complexity ceiling.
 *
 * @param result what examinePr found for the PR
 * @param sinks the PR numbers each kind of finding was recorded under
 * @param sinks.stalled the PR numbers that are stalled
 * @param sinks.superseded the PR numbers blocked by a superseding gate
 * @param sinks.neverScheduled the PR numbers GitHub never scheduled a run for
 */
export function reportExaminedPr(result: ExamineResult, sinks: FindingSinks) {
  if (result.superseded) reportBlocked(result.superseded, sinks.superseded);
  if (result.neverScheduled) reportNeverScheduled(result.neverScheduled, sinks.neverScheduled);
  if (result.conflicting) reportStalled(result.conflicting, sinks.stalled);
}

function reportBlocked(blocked: PrFinding, numbers: number[]) {
  console.log(`#${blocked.number} BLOCKED -- ${blocked.reason}`);
  numbers.push(blocked.number);
}

function reportNeverScheduled(flagged: PrFinding, numbers: number[]) {
  console.log(`#${flagged.number} NEVER_SCHEDULED -- ${flagged.reason}`);
  numbers.push(flagged.number);
}

function reportStalled(stalled: ConflictFinding, numbers: number[]) {
  console.log(`#${stalled.number} STALLED -- ${stalled.reason}`);
  console.log(`  conflicting: ${stalled.files.join(", ")}`);
  numbers.push(stalled.number);
}

/**
 * The one summary line for the never-scheduled check. It is printed whether or not anything was found, so an empty result is not silence.
 *
 * @param flagged the PR numbers GitHub never scheduled a run for
 */
export function neverScheduledLine(flagged: number[]): string {
  return flagged.length === 0
    ? "QUEUE: nothing open with zero scheduled runs -- every open, non-draft PR past the scheduling-jitter "
      + "floor has at least one check run."
    : `QUEUE: ${flagged.length} GitHub never scheduled a run for: ${flagged.join(" ")}`;
}

/**
 * The one summary line for the superseded-gate check, stated whether or not anything was found.
 *
 * @param blocked the PR numbers blocked by a superseding gate
 */
export function supersededLine(blocked: number[]): string {
  return blocked.length === 0
    ? "QUEUE: nothing blocked by a superseding gate -- no armed PR's newest gate failed after an older one succeeded."
    : `QUEUE: ${blocked.length} blocked by a superseding gate: ${blocked.join(" ")}`;
}
