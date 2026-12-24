import { delegates } from "../plugins/rows.ts";

/**
 * What this command asks of the code host (A11-160, step 5): the GitHub plugin's `rows`, which run `gh` themselves. `run` is optional everywhere below: a caller that has not moved (the gate's
 * arming port, the sweep, the outside home) hands its own executor, with its identity and call census, and one that has hands none. It is `(args) => stdout`, throwing as `gh` fails.
 */
export type Run = (ghArgs: string[]) => string;

export const reads = delegates("openBlockersOf", "openBlockersOfRow", "labelsOfRow", "readPullComments", "commentOnPull", "addLabelsToPull", "readPullForArming", "pullStateOf", "armedReasonOf", "armMergeOf",
  "trunkRunsPage", "readQueueSeat", "jumpToFront", "dequeueByHandCommand", "graphqlPoolOf", "settledReason");

/**
 * PURE. The OPEN blockers of one row, or `null` when its edge list cannot be trusted.
 *
 * `blockedBy.nodes` keeps CLOSED blockers (`waitingOn`'s own note), so only `OPEN` counts: a closed one is a wait that has
 * cleared. A node with no `state` is read as OPEN, the direction `waitingOn` takes. `null` is "the API did not say" -- no
 * `nodes` array, or `totalCount` larger than the page of nodes that came back and none of those open, so an open blocker may
 * be on the page that was not read. It is NEVER `[]`: silence about blockers is not "none".
 *
 *
 * @param {{ blockedBy?: { nodes?: unknown, totalCount?: unknown } } | null} row
 * @returns {number[] | null}
 *
 * The code host's (A11-160, step 5): it reads GitHub's blocked-by answer, and this is its delegate.
 */
export const { openBlockersOf } = reads;
