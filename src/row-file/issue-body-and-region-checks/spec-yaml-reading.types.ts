/** One line of a spec block: its indent, its text trimmed, and the raw line as written. */
export type SpecLine = { indent: number; text: string; raw: string; };

/** What a value after a `key:` or a `- ` is read from: the indent of its parent, the text on its line, and whether a sequence at the parent's indent is its value. */
export type ValueAfter = { parentIndent: number; rest: string; sameIndentSequence: boolean; };
