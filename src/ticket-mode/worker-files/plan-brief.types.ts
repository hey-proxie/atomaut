import type { Blocker, Ticket } from "../../plugins/contracts/tracker-records.types.ts";
import type { Finding, Replan } from "../brief-text/brief-ticket-text.types.ts";
import type { KeptClosedWork } from "../brief-text/closed-work-account.types.ts";
import type { HeldClaim } from "../plan-claims/path-claims.types.ts";
import type { RepositoryLessons } from "../retro/lessons-brief.types.ts";
import type { CommentsRead } from "../ticket-source/ticket-comments.types.ts";
import type { TicketRead } from "../ticket-source/ticket-read.types.ts";
import type { ParentTicket } from "./brief-sections.types.ts";

/** The inputs of the planning brief of one ticket. */
export type PlanBriefInputs = {
  ticket: Ticket; ticketDir: string; planDir: string; attachments: readonly string[]; parent?: ParentTicket;
  clones: Readonly<Record<string, string>>; uncloned?: readonly string[]; run: string; notes?: string; connectors?: readonly string[]; read?: TicketRead; comments?: CommentsRead; blockers?: readonly Blocker[]; findings?: readonly Finding[]; closed?: readonly KeptClosedWork[]; claims?: readonly HeldClaim[]; replan?: Replan;
  lessons?: readonly RepositoryLessons[];
  /** Set while this board can build a ticket twice (`tickets.competitive`): the plan may then ask for it. */
  competitive?: boolean;
  /** The project guidance section, empty when the repositories have none. */
  guidance?: string;
  replaced?: string;
};

/** One ticket of a batch, as its planning brief names it: the ticket, its downloaded files, and the ticket it is part of. */
export type BatchTicket = Readonly<{ ticket: Ticket; attachments: readonly string[]; parent: ParentTicket | null; read?: TicketRead; comments?: CommentsRead; blockers?: readonly Blocker[]; findings?: readonly Finding[]; closed?: readonly KeptClosedWork[] }>;
