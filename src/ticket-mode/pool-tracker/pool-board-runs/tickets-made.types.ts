import type { Ticket } from "../../../plugins/contracts/tracker-records.types.ts";
import type { WriterTicket } from "../../queue/queue-entries-and-outcomes.ts";

/** One ticket a writer run made, read back from the tracker, with the problem found on the way, if any. */
export type MadeTicket = Readonly<{ ticket: WriterTicket; problem: string | null }>;

/** A ticket read back from the tracker: the ticket, or none when the tracker has none. */
export type FoundTicket = Readonly<{ found: Ticket | null }>;

/** The tickets of a writer run as the record holds them, and the problem reading that record, if any. */
export type FiledOf = Readonly<{ tickets: WriterTicket[]; problem: string | null }>;
