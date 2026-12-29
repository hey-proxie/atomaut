/** An error the tracker marks as of an archived ticket. */
export type TicketArchivedFlag = { ticketArchived?: unknown };

/** Posts one comment on a ticket. */
export type Post = () => Promise<unknown>;

/** Where a line is said. */
export type Say = (line: string) => void;
