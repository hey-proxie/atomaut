import type { Ticket } from "../../plugins/contracts/tracker-records.types.ts";
import type { QueueView } from "../queue-view/queue-view.ts";

/** What `/api/queue-children` answers: the queue after, the keys it queued, and a note on any it left out or ordered by identifier, or null. */
export type QueueChildrenView = Readonly<{ queue: QueueView; keys: readonly string[]; note: string | null }>;

/** The tickets a parent's open sub-issues read as, and the ones among them that are themselves parents, with the tracker's note on the order. */
export type ChildTickets = Readonly<{ tickets: Ticket[]; nested: readonly string[]; note: string | null }>;
