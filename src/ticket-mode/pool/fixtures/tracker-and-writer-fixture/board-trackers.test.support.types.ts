/** The shape of a filing tracker's create. */

/** A ticket the board files, by its key and url. */
export type FiledTicket = { key: string; url: string };

/** Files a ticket through the tracker, and gives the ticket it made. */
export type CreateFiling = () => Promise<FiledTicket>;
