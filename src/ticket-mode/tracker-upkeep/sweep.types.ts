import type { TicketSource } from "../../plugins/contracts/tracker.types.ts";
import type { ActiveCount, ClosedTicket } from "../../plugins/contracts/tracker-records.types.ts";
import type { Offering } from "../../plugins/has-features.types.ts";
import type { ChecksFile } from "../after-merge/checks.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import type { ArchiveWaits, Split, TrackerUpkeep } from "./index.types.ts";
/** A board whose tracker can count its active tickets. */
export type CountingContext = PoolContext & Readonly<{ source: Offering<TicketSource, "activeTicketCount"> }>;

/** A board whose tracker can list its closed tickets and archive one. */
export type ArchivingContext = PoolContext & Readonly<{ source: Offering<TicketSource, "closedTickets" | "archive"> }>;

/** A board that archives, whose tracker can tell its tickets' pull requests. */
export type PullTellingContext = ArchivingContext & Readonly<{ source: Offering<TicketSource, "pullStates"> }>;

export /** Where a line of the upkeep is said: the board's log. */
type Say = (line: string) => void;

export /** A count: what the tracker answered, when it was asked for, and the record `before` the answer was awaited. */
type Count = Readonly<{ before: TrackerUpkeep; count: ActiveCount; at: number }>;

export /** What a pass's line says: what it archived of the `old` ones, the last `count` with the `waits` it put in force, and, of a pressed tracker, the `split` it found. */
type PassReport = Readonly<{ archived: number; old: number; count: Pick<TrackerUpkeep, "active" | "limit">; waits: ArchiveWaits; split?: Split }>;

export /** The closed tickets of a pass: those old enough, when the pass ran (`at`), and the `waits` in force. */
type OldEnough = Readonly<{ closed: readonly ClosedTicket[]; at: number; waits: ArchiveWaits }>;

export /** The tickets chosen to archive, oldest first, and the After-merge checks they were chosen by. */
type Chosen = Readonly<{ tickets: readonly ClosedTicket[]; checks: ChecksFile }>;

/** A board fixture for the upkeep tests: its directory and its clock. */
export type BoardFixture = { dir: string; clock: { ms: number } };

/** A board fixture's hook that says it is done. */
export type DoneHook = { done: () => void };

/** How many tickets were filed and requests queued since an earlier record. */
export type SinceCount = { filed: number; queued: number };

/** A closed ticket with the After-merge checks it was chosen by. */
export type ClosedTicketChecks = { ticket: ClosedTicket; checks: ChecksFile };

/** Writes one record change. */
export type RecordWrite = () => void;
