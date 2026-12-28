import type { Ticket } from "../../plugins/contracts/tracker-records.types.ts";
import type { CommentsRead } from "../ticket-source/ticket-comments.types.ts";

/** The ticket a worker's ticket is part of, and the paths of its downloaded files. */
export type ParentTicket = Readonly<{ ticket: Ticket; attachments: readonly string[] }>;

/** What a brief's comments are written from: the comments, the ticket and who reads them. */
export type TicketCommentsInput = { comments: CommentsRead | undefined; ticket: Ticket; audience: "plan" | "pull request"; heading?: string };
