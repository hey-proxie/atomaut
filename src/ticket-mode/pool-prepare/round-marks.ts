/**
 * The marks a run's round leaves beside its outcome file for the Stop hook to check it against: the stand-off's, the round cap's and the wait cycle's.
 */
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import type { PoolContext } from "../pool/pool-context.types.ts";
import { type Entry } from "../queue/queue-entries-and-outcomes.ts";
import { isCapPlanner } from "../queue/rounds/queue-cap.ts";
import { CAP_PLANNER_FILE } from "../round-limits/cap-files.ts";
import { CYCLE_PLANNER_FILE } from "../round-limits/cycle-files.ts";
import { bodyHash } from "../round-limits/standoff-body-hash.ts";
import { STANDOFF_PLANNER_FILE, STANDOFF_ROUND_FILE } from "../round-limits/standoff-files.ts";

/**
 * The marks a stand-off round is given beside its outcome file (A11-290), which no worker writes: the planner's round has `standoff-planner-run`, and the worker's `standoff-round.json`, the head and a hash of the description each of its pull requests has now, by address,
 * which the Stop hook compares with the pull request when the round says `reviewed`. Any other run has neither (`clearRunDirectory` removed the earlier run's). A pull request the code host cannot read keeps the head the stand-off was about and no description.
 * The description is read afresh, not as the sweep read it (A11-365).
 * @param context The pool context.
 * @param entry The run's queue entry.
 * @param directory The run's folder.
 */
export async function writeStandoffMarks(context: PoolContext, entry: Entry, directory: string): Promise<void> {
  removeStandoffMarks(directory);
  const { standoff } = entry;
  if (standoff === undefined || entry.review === undefined) return;
  if (standoff.stage === "planner") return void writeFileSync(join(directory, STANDOFF_PLANNER_FILE), "\n");
  if (standoff.stage !== "worker") return;
  const state = await Promise.all(entry.review.map(async ({ url }) => {
    const read = await context.codeHost.readReviewState(url, { fresh: true });
    return [url, { head: read?.head ?? standoff.head, body: typeof read?.view.body === "string" ? bodyHash(read.view.body) : null }] as const;
  }));
  writeFileSync(join(directory, STANDOFF_ROUND_FILE), `${JSON.stringify(Object.fromEntries(state))}\n`);
}

export function removeStandoffMarks(directory: string): void {
  rmSync(join(directory, STANDOFF_PLANNER_FILE), { force: true });
  rmSync(join(directory, STANDOFF_ROUND_FILE), { force: true });
}

/**
 * The mark the planner's round at the round cap is given beside its outcome file (A11-343), which no worker writes; any other run has none (`clearRunDirectory` removed the earlier run's).
 * @param entry The run's queue entry.
 * @param directory The run's folder.
 */
export function writeCapMark(entry: Entry, directory: string): void {
  rmSync(join(directory, CAP_PLANNER_FILE), { force: true });
  if (isCapPlanner(entry)) writeFileSync(join(directory, CAP_PLANNER_FILE), "\n");
}

/**
 * The mark the planner's round for a wait cycle is given beside its outcome file (A11-497), holding the blocker relations it may break, for the Stop hook to check its decision against; any other run has none (`clearRunDirectory` removed the earlier run's).
 * @param entry The run's queue entry.
 * @param directory The run's folder.
 */
export function writeCycleMark(entry: Entry, directory: string): void {
  rmSync(join(directory, CYCLE_PLANNER_FILE), { force: true });
  if (entry.cycleRound !== undefined) writeFileSync(join(directory, CYCLE_PLANNER_FILE), `${JSON.stringify({ id: entry.cycleRound.id, edges: entry.cycleRound.edges })}\n`);
}
