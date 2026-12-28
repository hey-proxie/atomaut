import type { Blocker } from "../../../plugins/contracts/tracker-records.types.ts";
import type { WaitCycle } from "../../board-view/wait-cycles.types.ts";
import type { BlockerWait } from "../../queue/queue-blocker-wait.types.ts";
import type { Entry } from "../../queue/queue-entries-and-outcomes.ts";

/** A run whose worker waits on a ticket that is not done, and the cycle it is in, if any: the run is let go of to wait. */
export type BlockerRelease = Readonly<{ entry: Entry; wait: BlockerWait; cycle: ReadonlySet<string> | undefined }>;

/** A run that is queued stopped and waits on tickets the tracker does not list, with the keys it waits on. */
export type UnlistedRead = Readonly<{ entry: Entry; keys: readonly string[] }>;

/** A queued stopped run whose deadline has passed (HEY-557): its key, the tickets it waits on, and those whose relation the board made. */
export type ExpiredWait = Readonly<{ key: string; keys: readonly string[]; recorded: readonly string[] }>;

/** A ticket the tracker is told is blocked: its key, the tickets that block it, and its blockers as last read before. */
export type BlockedTicket = Readonly<{ key: string; keys: readonly string[]; listed: readonly Blocker[] | undefined }>;

/** One "`blocker` blocks `waiter`" relation. */
export type WaitRelation = Readonly<{ blocker: string; waiter: string }>;

/** What one pass of the ticket waits settles: the waits their deadline ends, the runs to let go of, the wait cycles found and the unlisted reads due. */
export type WaitSettlePlan = Readonly<{ expired: readonly ExpiredWait[]; releases: readonly BlockerRelease[]; cycles: readonly WaitCycle[]; reads: readonly UnlistedRead[] }>;

/** A stopped run to queue behind the tickets it waits on: its key, the entry it is, and the wait. */
export type BehindBlocker = Readonly<{ key: string; current: Entry; wait: BlockerWait }>;
