import type { TicketSource } from "../../../plugins/contracts/tracker.types.ts";
import type { Ticket } from "../../../plugins/contracts/tracker-records.types.ts";

/** What the ticket's files are read from: the tracker, the ticket, the plan's pattern, and the folder the files are downloaded into. */
export type RegionFilesInputs = { tracker: TicketSource; ticket: Ticket; plan: string | null; directory: string };
