/** A value the `spec` block reader reads: a scalar, a list or a mapping. A `null` scalar is `null`, not one of these. */
export type SpecValue = string | boolean | (SpecValue | null)[] | { [key: string]: SpecValue | null };

/** A mapping the `spec` block reader reads, keyed by the field names the block writes. */
export type SpecMap = { [key: string]: SpecValue | null };

/** What the reader makes of a block: its value, or a refusal that names the line it cannot read. */
export type ParseResult = { ok: true; value: SpecValue | null } | { ok: false; line: number; reason: string };

/** One line of a block: its number counted from the block's first line, its indent and its text. */
export type BlockLine = { no: number; indent: number; text: string };

/** The error the reader throws for a line it cannot read, carrying that line's number when it has one. */
export type SpecLineError = { specLine?: unknown };
