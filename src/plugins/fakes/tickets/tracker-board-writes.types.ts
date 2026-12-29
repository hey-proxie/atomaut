import type { BoardComment } from "./tracker-reads.types.ts";

/** A ticket a claim names: its key and the person who claimed it. */
export type TicketClaim = { key: string; claimant: string };

/** A request to undo a ticket's completion: the ticket's key, the comment asking for the undo, and the comments the ticket has so far. */
export type UndoRecord = { key: string; comment: string; comments: BoardComment[] };
