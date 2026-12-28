import type { Ledger, WaitingAsk } from "../jobserver/index.types.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import type { HeldLease } from "../wait-on/index.types.ts";

/** An error of the fleet's client, which keeps what stopped the client from running. */
export type CausedError = Error & Readonly<{ cause?: NodeJS.ErrnoException }>;

/** A filled run's start, and a person's ticket it may give way to, in the world both are judged in. */
export type PersonsTicket = Readonly<{ entry: Entry; candidate: Entry; world: GiveWayWorld }>;

/** The queued entry a chain of blockers is walked from, and the run it is looked for. */
export type Chain = Readonly<{ queue: Queue; run: string }>;

/** The leases of the fleet as last read, or why they are not known. */
export type FleetHeld = Readonly<{ leases: readonly HeldLease[] }> | Readonly<{ unread: string }>;

/** The last answer about the fleet's leases, and when it came. */
export type FleetAnswer = Readonly<{ held: FleetHeld; at: number }>;

/** What the pool keeps of its reads of the fleet's leases: when the last was asked for, whether it is still out, and the last answer. */
export type FleetRead = { askedAt: number; reading: boolean; answer: FleetAnswer | null };

/** What a filled run's start is judged against: the queue, the budget's leases and waiting asks, the fleet's leases (asked for only when nothing else holds the run) and the runs this pass has already admitted. */
export type GiveWayWorld = Readonly<{ queue: Queue; ledger: Ledger; waiting: readonly WaitingAsk[]; fleet: () => FleetHeld; admitted: ReadonlySet<string> }>;
