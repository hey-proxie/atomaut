import type { TicketComment } from "../../plugins/contracts/tracker-records.types.ts";

/** What the board read of a ticket's comments: the comments and whether the tracker gave every one, or why it read none. */
export type CommentsRead = Readonly<{ kind: "read"; comments: readonly TicketComment[]; complete: boolean } | { kind: "unread"; why: string }>;

/** Who the comments section is for: a planner, whose plan names the comments it acted on, or a worker, whose pull request body does. */
export type CommentsAudience = "plan" | "pull request";

/** The brief's settings for the comments section: the ticket's page, who the section is for, and its heading line. */
export type CommentsTextOptions = Readonly<{ url: string; audience: CommentsAudience; heading?: string }>;

/** What the section says when the board could not read the comments: why, the ticket's page, who it is for, and its heading line. */
export type UnreadTextInput = Readonly<{ why: string; url: string; audience: CommentsAudience; heading: string }>;

/** What the section says of the comments it shows: those shown, those left out, whether the tracker gave every one, the ticket's page, who it is for, and its heading line. */
export type ShownTextInput = Readonly<{ shown: readonly TicketComment[]; dropped: readonly TicketComment[]; complete: boolean; url: string; audience: CommentsAudience; heading: string }>;

/** The comments a brief shows, the newest within its bounds, and the ones it leaves out. */
export type BoundedComments = { shown: TicketComment[]; dropped: TicketComment[] };

/** The options a test reads a comments read with: whether the tracker gave every comment. */
export type CommentsReadOptions = { complete?: boolean };
