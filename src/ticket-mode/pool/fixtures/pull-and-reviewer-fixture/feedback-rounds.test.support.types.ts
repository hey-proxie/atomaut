/** The shape of a feedback round to end. */

import type { createPool } from "../../pool.ts";

/** The options of a finished round: the pool, the herdr statuses, and the ticket folder the worker writes into. */
export type FinishRoundGiven = { pool: ReturnType<typeof createPool>; status: Map<string, string>; dir: string };
