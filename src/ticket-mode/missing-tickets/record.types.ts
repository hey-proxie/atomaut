/** What is kept of a ticket the tracker refused: how often and, once it counts as gone, when and in the tracker's words. */
export type MissingTicket = Readonly<{ refusals: number; goneAt?: string; said?: string }>;

/** What the file holds, by ticket key. */
export type MissingFile = Readonly<{ tickets: Readonly<Record<string, MissingTicket>> }>;

/** A file's contents as read from disk, before it is known to be a record of missing tickets. */
export type MissingFileShape = { tickets?: unknown };

/** A ticket's entry as read from disk, before it is known to be a record of a missing ticket. */
export type MissingTicketShape = { refusals?: unknown };
