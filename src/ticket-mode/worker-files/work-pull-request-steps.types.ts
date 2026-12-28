import type { Keywords, Ticket } from "../../plugins/contracts/tracker-records.types.ts";
import type { TicketRead } from "../ticket-source/ticket-read.types.ts";

/** What the steps that open a pull request of a ticket are given. */
export type PullRequestStepInputs = { ticket: Ticket; prOpenCommand: string; prReview: string | null; keywords: Keywords; read: TicketRead | undefined };

/** What the steps of opening a pull request are given. */
export type OpeningStepInput = { opening: string; ticket: Ticket; prReview: string | null; keywords: Keywords; read: TicketRead | undefined };
