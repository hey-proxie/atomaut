import type { TicketSource } from "../../plugins/contracts/tracker.types.ts";
import type { TicketComment } from "../../plugins/contracts/tracker-records.types.ts";

/** What the route reads through: the enabled tracker's source. */
export type TrackerReadDependencies = Readonly<{ source: TicketSource }>;

/** A request as the route reads it: its method and its path. */
export type TrackerReadRequest = Readonly<{ method: string; path: string }>;

/** The comments as the route answers them: every one, oldest first, and whether the tracker gave them all. */
export type TextComments = Readonly<{ items: readonly TicketComment[]; complete: boolean }>;

/** The answer: the ticket's own fields, and its comments, or null with why when they were not read. */
export type TicketTextRead = Readonly<{ key: string; title: string; url: string; status: string; description: string; comments: TextComments | null; commentsFailure?: string }>;
