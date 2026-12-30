// @ts-check
/**
 * The settling of an outcome that nothing waits on.
 */

import type { PoolContext } from "../../pool/pool-context.types.ts";
import { underWay } from "../../pool/work-under-way.ts";
import type { Say } from "./background.types.ts";

/**
 * Settles `work` for a run nothing waits on: a failure is said through `say`, and never stops the board.
 * @param context the pool, which holds the work until it ends
 * @param work the settling, already started
 * @param say what a failure of `work` is said as, given the error
 */
export function settleInBackground(context: PoolContext, work: Promise<void>, say: Say): void {
  void underWay(context, "the settling of a run's outcome", work).catch(say);
}
