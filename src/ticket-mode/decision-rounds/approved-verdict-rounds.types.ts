import type { queuedBoard } from "../pool/standoff/body-change-fixture.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import type { ApprovedPull } from "../queue/run-log.types.ts";

/** A queued round as the approval read judges it: the run's ticket key, and when its last end was written (ms; 0 for none). */
export type RoundSince = Readonly<{ key: string; since: number }>;

/** How a queued round is ended once every open pull request is approved: the approved pull requests, and when the read that proved them began. */
export type ApprovedSettlement = Readonly<{ approved: readonly ApprovedPull[]; readAt: number }>;

/** The run a verdict test drives: the board it queued and what it did. */
export type Run = Awaited<ReturnType<typeof queuedBoard>>;

/** A case of the stays-in-the-round test: the fields that make the round answer more than the requested changes. */
export type RoundOver = Readonly<{ over: Partial<Entry> }>;

/** The options of a read of a pull request's reviews: whether the read must be fresh. */
export type FreshReadOptions = Readonly<{ fresh?: boolean }>;
