import type { Blocker, PullState } from "../../../plugins/contracts/tracker-records.types.ts";
import type { WaitCycle } from "../../board-view/waits/wait-cycles.types.ts";
import type { Entry } from "../../queue/queue-entries-and-outcomes.ts";
import type { BlockerWait, PullWait } from "../../queue/waits/queue-blocker-wait.types.ts";
import type { TicketPull } from "../../wait-on/index.types.ts";
import type { Judged } from "../../wait-on/wait-verdict.types.ts";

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

/** What one pass of the ticket waits settles: the waits their deadline ends, the waits on pull requests to read, the runs to let go of, the wait cycles found and the unlisted reads due. */
export type WaitSettlePlan = Readonly<{ expired: readonly ExpiredWait[]; releases: readonly BlockerRelease[]; pulls: readonly DuePullWaits[]; cycles: readonly WaitCycle[]; reads: readonly UnlistedRead[] }>;

/** A stopped run to queue behind the tickets it waits on: its key, the entry it is, and the wait. */
export type BehindBlocker = Readonly<{ key: string; current: Entry; wait: BlockerWait }>;

/** A queued stopped run with waits on pull requests to read (HEY-557): its key, and each wait by the ticket it is on. */
export type DuePullWaits = Readonly<{ key: string; waits: readonly [string, PullWait][] }>;

/** The pull requests the tracker lists for one ticket a queued run waits on, with the wait. */
export type PulledStates = Readonly<{ waited: string; wait: PullWait; pulls: Readonly<Record<string, PullState>> }>;

/** A wait to let go of because a pull request ended it: the run's key, the ticket it waited on, and when the run was stopped for it. */
export type EndedPullWait = Readonly<{ key: string; waited: string; at: number; pull: TicketPull | undefined }>;

/** What a run's waits on pull requests are queued on (HEY-557): the latest reading of its wait, and whether it is in a wait cycle with a ticket the wait names. */
export type PullGrounds = Readonly<{ judged: Judged | null; isInCycle: boolean }>;
