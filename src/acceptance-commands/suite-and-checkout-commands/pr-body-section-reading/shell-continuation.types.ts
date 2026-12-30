/** The lines of a command as it starts, and how far its continuation lines may run. */
export type ContinuationRequest = { lines: string[]; startIndex: number; firstLine: string; limit: number; };

/** A command joined from its continuation lines, and how many lines past its first it consumed. */
export type JoinedCommand = { command: string; consumed: number; };

/** Where the scan of a shell line stands: the open quote, whether a word starts here, and the next character. */
export type ShellScan = { quote: string | null; atWordStart: boolean; next: number; };
