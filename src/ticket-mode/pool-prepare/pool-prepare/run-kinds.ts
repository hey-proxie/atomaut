// @ts-check
/**
 * What kind of run an entry starts as: the planner of a stand-off, and whether it opens pull requests.
 */

import type { PoolContext } from "../../pool/pool-context.types.ts";
import { isPlanning } from "../../pool/pool-state.ts";
import type { Entry } from "../../queue/queue-entries-and-outcomes.ts";
import { isCapPlanner } from "../../queue/rounds/queue-cap.ts";

/**
 * Whether the run is the planner's round for a stand-off (A11-290): a review round of the ticket's pull requests that starts as the planner, not as the worker.
 * @param entry The run's queue entry.
 */
export const isStandoffPlanner = (entry: Entry): boolean => entry.standoff?.stage === "planner" && entry.review !== undefined;

/**
 * Whether a run is one that opens pull requests: a worker's, in a first run or a round, and no planner's of any kind.
 * @param context The pool context.
 * @param entry The run's queue entry.
 */
export const doesOpenPullRequests = (context: PoolContext, entry: Entry): boolean => !isPlanning(context, entry) && !isStandoffPlanner(entry) && !isCapPlanner(entry);
