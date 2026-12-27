/** A Region section split in two: the `<repo>:<path>` entries its backticked lines declare, and the text without those lines. */
export type QuotedSection = { entries: string[]; rest: string; };
