/** The ticket a send holds in the speech queue: its file name, and its id. */
export type HeldTicket = Readonly<{ name: string; id: string }>;

/** Reads the id of the ticket at the head of the queue, or undefined when there is none. */
export type HeadId = () => string | undefined;
