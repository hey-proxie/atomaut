/** The text of a ticket as the tracker read it: its description, and when it was last updated, null when the tracker does not say. */
export type TicketTextRead = Readonly<{ description: string; updatedAt: string | null }>;
