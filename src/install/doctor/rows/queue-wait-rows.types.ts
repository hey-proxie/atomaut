/** How a test describes one long wait: whether the ticket it waits on can move by itself, and what the wait is on. */
export type LongWaitOptions = { moves: boolean; kind?: "blocker" | "files" };
