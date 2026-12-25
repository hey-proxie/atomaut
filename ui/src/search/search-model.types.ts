import type { QueueListEntry, QueueView, TicketView } from "../api/types.ts";

/** What a row needs of an open ticket, and all a remembered one keeps: enough to draw it again and to open it on the Tickets page. */
export type OpenTicket = Pick<TicketView, "key" | "title" | "project" | "assignee" | "labels" | "status" | "statusType" | "statusOrder" | "priority">;

/** One row of the palette: a ticket by its key and title, the open ticket when one is known (it can be opened on Tickets), and its run in the queue when it has one. */
export type Match = Readonly<{ key: string; title: string; ticket: OpenTicket | null; run: QueueListEntry | null }>;

/** One stretch of a text, and whether it is the part the query matched. */
export type Part = Readonly<{ text: string; hit: boolean }>;

/** What the search merges: the tracker's matches, the queue whose runs join them, the tickets the shell has read, and the text typed. */
export type MatchesInput = Readonly<{ found: readonly TicketView[]; queue: QueueView | null; known: readonly TicketView[]; text: string }>;

/** What the line above the results says: the query, whether it is still searching, whether the tracker refused, the match count and the shortest query that searches. */
export type CountState = Readonly<{ query: string; searching: boolean; refused: boolean; count: number; minChars: number }>;

/** A row's status: the words its status reads as, and the colour class they are drawn in. */
export type StatusLine = Readonly<{ label: string; tone: string }>;

/** Where a match sits in a text: the stretch before it starts at `from`, the match runs from `at` to `end`. */
export type MatchSpan = Readonly<{ from: number; at: number; end: number }>;
