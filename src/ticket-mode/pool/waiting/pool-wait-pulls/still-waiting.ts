// @ts-check
/**
 * Whether a run still waits on the note it was read with, asked after each await.
 */

import { isRoundBeingChecked } from "../../../pool-settle/pool-settle/feedback-round.ts";
import type { Entry } from "../../../queue/queue-entries-and-outcomes.ts";
import type { PoolContext } from "../../pool-context.types.ts";

/**
 * Whether the run of `entry` still waits on its `working` note: it runs, and has not since written `reviewed`, whose round is being read in `context`.
 * @param context the pool's context
 * @param entry the run
 */
export const isStillWaiting = (context: PoolContext, entry: Entry): boolean => entry.working !== undefined && entry.phase === "running" && !isRoundBeingChecked(context, entry);
