/** Watching a run's pull requests, and the round a watch starts. */

import { writeFileSync } from "node:fs";
import { join } from "node:path";

import { poolWorkSettled } from "../../../pool-settle/pool-settled-fixture.ts";
import type { createPool } from "../../pool.ts";
import { herdrName } from "../../pool.ts";
import { settled } from "../run-setup-fixture.test.support.ts";
import type { FinishRoundGiven } from "./feedback-rounds.test.support.types.ts";

/** Let the tick that a feedback round wakes, which `watchFeedback` does not wait for, start the round. */
export const roundStarted = () => poolWorkSettled();

/**
 * A red check is rerun before a worker is asked (A11-300): the first watch reruns it, and the next, which reads it red again, starts the round.
 * @param pool the pool that is watched
 */
export async function rerunThenRound(pool: ReturnType<typeof createPool>) {
  await watchRound(pool);
  await watchRound(pool);
}

/**
 * Watches for feedback once, then waits for the round it starts, which must end before the test's directory is removed.
 * @param pool the pool that is watched
 */
export async function watchRound(pool: ReturnType<typeof createPool>) {
  await pool.watchFeedback();
  await roundStarted();
}
/**
 * A round's brief without the line that tells the worker how to say a failure is not its change's (A11-300).
 * @param feedback the round's brief, or nothing
 */
export const briefWithoutAdvice = (feedback: string | undefined = ""): string => feedback.split("\n").filter((line) => !line.startsWith("If a check above failed for a reason that is not your change")).join("\n");

/**
 * Ends the feedback round a watch started: its worker is idle and writes a reviewed outcome, which settles the run Ready to merge again.
 * @param given the pool, the status map and the ticket folder of the run
 * @param given.pool the pool that is ticked
 * @param given.status the state each agent reports, keyed by its herdr name
 * @param given.dir the ticket folder the worker writes its outcome into
 */
export async function finishRound({ pool, status, dir }: FinishRoundGiven) {
  status.set(herdrName("NBF-1"), "idle");
  writeFileSync(join(dir, "outcome.json"), JSON.stringify({ kind: "reviewed" }));
  await pool.tick();
  await settled();
  status.delete(herdrName("NBF-1"));
}
