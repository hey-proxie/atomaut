/** Whether a body line is a field's header: not matched, or matched with the command it carries inline, if any. */
export type HeaderMatch = { matched: false; } | { matched: true; inline: string | null; };

/** The two spellings of a field header: the markdown heading, and the bold or plain `Field:` form. */
export type SectionHeaderPatterns = { heading: RegExp; plain: RegExp; };

/** The lines of a block being read, and the commands read from it so far. */
export type CommandBlock = { lines: string[]; commands: string[]; };

/** Where the scan of a bare block stands: the next line, and whether it is inside a fence or an HTML comment. */
export type BlockScan = { next: number; inFence: boolean; inHtmlComment: boolean; };

/** A test on a trimmed line that says whether it ends a block. */
export type LineEndTest = (trimmed: string) => boolean;

/** The lines of a command as it starts, and how far its continuation lines may run. */
export type ContinuationRequest = { lines: string[]; startIndex: number; firstLine: string; limit: number; };

/** A command joined from its continuation lines, and how many lines past its first it consumed. */
export type JoinedCommand = { command: string; consumed: number; };

/** Where the scan of a shell line stands: the open quote, whether a word starts here, and the next character. */
export type ShellScan = { quote: string | null; atWordStart: boolean; next: number; };
