import type { Ticket } from "../ticket-source/source.ts";

/** A ticket and the folder its files are in. */
export type TicketFolder = { ticket: Ticket; dir: string };

/** The ticket a brief is written for. */
export type TicketInput = { ticket: Ticket };
