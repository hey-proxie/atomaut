/** A ticket description as the After-merge reader walks it (HEY-549). Types only. */

/** What a line of a description is. `skip` is text that is not read: fenced, quoted or indented code. `fold` opens or closes a collapsible block. */
export type RowKind = "blank" | "heading" | "bullet" | "text" | "fold" | "skip";

/** One line of a description: its kind, the spaces before it and its words, a bullet's marker left out. */
export type Row = Readonly<{ kind: RowKind; indent: number; words: string; raw: string }>;

/** What is open above a line: the kind of the line before it, and whether a list or a quote's paragraph goes on. */
export type Above = Readonly<{ kind: RowKind; isInList: boolean; isInQuote: boolean }>;

/** The words of one bullet or paragraph, and the index past its last row. */
export type Block = Readonly<{ words: string; end: number }>;

/** The lines one step of the walk read, and the index it goes on at. */
export type Read = Readonly<{ lines: readonly string[]; end: number }>;

/** Where a list begins, and the indent its bullets must pass: the labelled bullet's, or -1 after a paragraph. */
export type ListStart = Readonly<{ from: number; deeperThan: number }>;

/** A line just read, and whether a fence holds it. */
export type JustRead = Readonly<{ row: Row; isFenced: boolean }>;
