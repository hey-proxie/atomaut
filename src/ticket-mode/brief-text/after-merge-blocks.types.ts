/** A ticket description as the After-merge reader walks it (HEY-549). Types only. */

/** What a line of a description is. `skip` is text that is not read: fenced, quoted or indented code. `fold` opens or closes a collapsible block. */
export type RowKind = "blank" | "heading" | "bullet" | "text" | "fold" | "skip";

/** One line of a description: its kind, the spaces before it and its words, a bullet's marker left out. */
export type Row = Readonly<{ kind: RowKind; indent: number; words: string; raw: string }>;

/** The words of one bullet or paragraph, and the index past its last row. */
export type Block = Readonly<{ words: string; end: number }>;
