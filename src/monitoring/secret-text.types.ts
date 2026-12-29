/** A text without its secret lines, and how many were left out. */
export type SecretFree = Readonly<{ text: string; left: number }>;

/** One secret found in a text: from `start` to `end`, by the pattern called `pattern`. `kept` is what of it a caller may say again: a variable's name and separator, say. */
export type SecretSpan = Readonly<{ start: number; end: number; pattern: string; kept: string }>;

/** What stands for one secret of a text. */
export type SecretWords = (span: SecretSpan) => string;

/** The list ready to match: each pattern, those that are not the key block's marker, and that marker. */
export type Compiled = Readonly<{ patterns: readonly Readonly<{ name: string; regex: RegExp }>[]; shapes: readonly Readonly<{ name: string; regex: RegExp }>[]; edges: RegExp }>;

/** Where the list is kept once it is read. */
export type Held = { list?: Compiled };
