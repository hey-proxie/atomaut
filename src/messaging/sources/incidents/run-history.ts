/** Workflow runs in time order, and the run of bad ones a condition began with. */
import type { RunAnswer } from "../answers.types.ts";
import { instant } from "../stall.ts";
import type { RunPredicate } from "./run-history.types.ts";

/**
 * The runs from the newest back, while each one is bad.
 * @param runs the runs, newest first
 * @param isBad says whether a run is bad
 */
export function currentStreak(runs: RunAnswer[], isBad: RunPredicate) {
  const streak = [];
  for (const run of runs) {
    if (!isBad(run)) break;
    streak.push(run);
  }
  return streak;
}

/**
 * The oldest run of a streak, which is the last one in it. A streak is only made where a run is bad, so it is never empty.
 * @param streak the runs, newest first
 */
export function lastRun(streak: RunAnswer[]): RunAnswer {
  const last = streak.at(-1);
  if (last === undefined) throw new RangeError("a streak with no run has no last one");
  return last;
}

/**
 * Newest first, whatever order the reader returned.
 * @param runs the runs in any order
 */
export function newestFirst(runs: RunAnswer[]): RunAnswer[] {
  if (!Array.isArray(runs)) throw new TypeError("runs: an array is required");
  return [...runs].toSorted((a, b) => concludedAt(b) - concludedAt(a));
}

/**
 * The run's time as the condition's start: when it CONCLUDED if it says so (a red run is red from the moment it fails, not from the
 * moment the push started it).
 * @param run a run as GitHub returns it
 */
export function concludedAt(run: RunAnswer): number {
  return instant(run.updated_at ?? run.created_at, "run.updated_at");
}
