// @ts-check
/** The types of the transcript reader: what a transcript shows, and what was last read of one. */

/** What a transcript shows of its run's background work: `live` when a shell, a Monitor, an agent or a Workflow run runs, `over` when none does. */
export type TranscriptBackground = "live" | "over";

/** What was last read of one transcript: the size and time it had, what it showed (`shown`), the process start it was judged against, and the answer given. */
export type Read = Readonly<{ size: number; mtimeMs: number; startedAt: number | null; shown: TranscriptBackground; answer: TranscriptBackground }>;

/** The text of a transcript that was just read, and what it shows. */
export type ShownText = Readonly<{ text: string; shown: TranscriptBackground }>;

/** When the Claude process that holds a session started, in epoch milliseconds, or null when it cannot be read. */
export type ProcessStart = () => Promise<number | null>;

/** Reads when the Claude process of a pane started, in epoch milliseconds, or null when it cannot. */
export type ClaudeStartReader = () => number | null;
