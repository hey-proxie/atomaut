import type { Ticket } from "../../plugins/contracts/tracker-records.types.ts";
import { type PullRequest } from "../queue/queue-entries-and-outcomes.ts";
import type { ReleasedWait } from "../queue/waits/queue-blocker-wait.types.ts";
import type { TicketRead } from "../ticket-source/ticket-read.types.ts";

/** The inputs of the review brief of one ticket. */
export type ReviewBriefInputs = {
  ticket: Ticket; folder: string; ticketDir: string; toolCommand?: string; prs: readonly PullRequest[]; notes?: string; reviewNotes?: string;
  connectors?: readonly string[]; resumed: boolean; feedback?: string; asked?: boolean; decisions?: boolean; standoff?: boolean; conflict?: string; prReview?: string; read?: TicketRead; previous?: TicketRead; held?: string; released?: readonly ReleasedWait[];
  replaced?: string; boardRecords?: readonly string[];
};
