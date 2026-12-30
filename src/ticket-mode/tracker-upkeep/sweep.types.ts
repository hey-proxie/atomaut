import type { TicketSource } from "../../plugins/contracts/tracker.types.ts";
import type { ActiveCount } from "../../plugins/contracts/tracker-records.types.ts";
import type { Offering } from "../../plugins/has-features.types.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import type { TrackerUpkeep } from "./index.types.ts";

/** A board whose tracker can count its active tickets. */
export type CountingContext = PoolContext & Readonly<{ source: Offering<TicketSource, "activeTicketCount"> }>;

/** A board whose tracker can list its closed tickets and archive one. */
export type ArchivingContext = PoolContext & Readonly<{ source: Offering<TicketSource, "closedTickets" | "archive"> }>;

export /** Where a line of the upkeep is said: the board's log. */
type Say = (line: string) => void;

export /** A count: what the tracker answered, when it was asked for, and the record `before` the answer was awaited. */
type Count = Readonly<{ before: TrackerUpkeep; count: ActiveCount; at: number }>;

/** A board fixture for the upkeep tests: its directory and its clock. */
export type BoardFixture = { dir: string; clock: { ms: number } };

/** A board fixture's hook that says it is done. */
export type DoneHook = { done: () => void };

/** How many tickets were filed and requests queued since an earlier record. */
export type SinceCount = { filed: number; queued: number };

/** Writes one record change. */
export type RecordWrite = () => void;
