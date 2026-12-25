import type { Entry } from "../../queue/queue-entries-and-outcomes.ts";
import type { Run } from "./index.types.ts";

/** A round that ended: its ticket, when it started, the account its worker writes as, and the stand-off its run holds. */
export type Round = Readonly<{ key: string; startedAt: number; self: string; standoff: Entry["standoff"] }>;

/** The window of replies to a block: the moment the block was posted and the account the worker writes as. */
export type ReplyWindow = Readonly<{ since: number; self: string }>;

/** A case of a feedback round that ends reviewed: how the worker's round went, and what the test does to the run. */
export type ReviewedCase = Readonly<{ how: string; act: RunAction }>;

/** A step a test takes on a feedback round's run. */
export type RunAction = (run: Run) => unknown;
