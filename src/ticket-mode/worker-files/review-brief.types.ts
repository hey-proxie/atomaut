import { type Ticket } from "../ticket-source/source.ts";
import { type PullRequest } from "../queue/queue-entries-and-outcomes.ts";
import type { TicketRead } from "../ticket-source/ticket-read.types.ts";
import type { ReleasedWait } from "../queue/queue-blocker-wait.types.ts";

/** The inputs of the review brief of one ticket. */
export type ReviewBriefInputs = {
  ticket: Ticket; folder: string; ticketDir: string; prs: readonly PullRequest[]; notes?: string; reviewNotes?: string;
  connectors?: readonly string[]; resumed: boolean; feedback?: string; asked?: boolean; decisions?: boolean; standoff?: boolean; conflict?: string; prReview?: string | null; read?: TicketRead; previous?: TicketRead; held?: string; released?: readonly ReleasedWait[];
  replaced?: string; boardRecords?: readonly string[];
};
