/**
 * What a run of the stages came to: what failed, and the last line that says so.
 */

import type { StagedRun } from "../check-changed/check-stages.types.ts";

/** What a run that was told to end lists among what failed: it has not passed, whatever its stages say. */
const ENDED = "ended by SIGTERM";

/**
 * The names of the stages of `run` that failed, in the order the stages were given, and {@link ENDED} last for a run that was told to end.
 * @param run how the stages ended
 * @returns what failed
 */
export const failedStages = (run: StagedRun): string[] => [...run.stages.filter((stage) => stage.status !== 0).map((stage) => stage.name), ...(run.isEnded === true ? [ENDED] : [])];

export const seconds = (ms: number, digits: number): string => (ms / 1000).toFixed(digits);

/**
 * The last line of a run: whether it passed, how long it took, and how long each stage did.
 * @param run how the stages ended
 * @returns the line
 */
export function describeRun(run: StagedRun): string {
  const failed = failedStages(run);
  const times = run.stages.map((stage) => `${stage.name} ${seconds(stage.ms, 0)} s`).join(", ");
  const how = failed.length === 0 ? "passed" : `FAILED: ${failed.join(", ")}`;
  return `check:changed: ${how} in ${seconds(run.wallMs, 0)} s (${times})`;
}
