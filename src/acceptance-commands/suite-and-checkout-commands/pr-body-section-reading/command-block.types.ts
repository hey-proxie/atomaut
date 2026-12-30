/** The lines of a block being read, and the commands read from it so far. */
export type CommandBlock = { lines: string[]; commands: string[]; };

/** Where the scan of a bare block stands: the next line, and whether it is inside a fence or an HTML comment. */
export type BlockScan = { next: number; inFence: boolean; inHtmlComment: boolean; };

/** A test on a trimmed line that says whether it ends a block. */
export type LineEndTest = (trimmed: string) => boolean;
