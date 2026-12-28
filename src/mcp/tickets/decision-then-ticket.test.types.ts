import type { Ticket } from "../../plugins/contracts/tracker-records.types.ts";

/** How a test changes the run of its ticket on the board: the fields it sets over the queued entry. */
export type RunOverride = (ticket: Ticket) => object;

/** The body a board answers with when it refuses a request. */
export type ErrorBody = Readonly<{ error?: unknown }>;
