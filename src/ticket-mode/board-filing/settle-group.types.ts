import type { Covering } from "./covering.types.ts";
import type { Placement } from "./descent/placement.types.ts";
import type { PendingDetector, PendingFinding, PendingGroup } from "./pending.types.ts";

/** A group whose first member is a ticket to file, not a request to the ticket writer. */
export type TicketGroup = PendingGroup & Readonly<{ first: PendingDetector | PendingFinding }>;

/** A group whose findings are still wanted, with where their ticket stands. */
export type PlacedGroup = Readonly<{ group: TicketGroup; placement: Placement }>;

/** A tracker's answer that a ticket covers the finding. */
export type Covered = Extract<Covering, { state: "covered" }>;

/** The key of a ticket the tracker has filed. */
export type FiledTicket = { key: string };

/** A ticket filed for a group, with what the ledger records of it. */
export type FiledRecord = Readonly<{ key: string; title: string; placement: Placement | null; at: number }>;

/** A finding that a run found, by its id and the run's ticket key. */
export type RelatedFinding = Readonly<{ id: string; runKey: string }>;

/** What an error a tracker threw may carry to say a ticket of the write is archived. */
export type TicketArchivedFlag = { ticketArchived?: unknown };

/** A link from one ticket to another that the tracker refused, and what it threw. */
export type Refusal = Readonly<{ from: string; to: string; error: unknown }>;
