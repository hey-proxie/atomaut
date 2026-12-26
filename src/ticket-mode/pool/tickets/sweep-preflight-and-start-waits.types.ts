/** What the board asked the code host for in one read: the pull request urls, and the stacked ones among them. */
export type AskedPulls = { urls: readonly string[]; stacked: string[] };

/** The answer a fake command gives: its exit status (null when it was killed) and its output. */
export type CommandAnswer = { status: number | null; output: string };

/** The text of a ticket the board writes: its title and description, each optional. */
export type TicketText = { title?: string; description?: string };

/** A ticket the board wrote, by its key, with the text it wrote. */
export type WrittenTicket = { key: string; text: TicketText };
