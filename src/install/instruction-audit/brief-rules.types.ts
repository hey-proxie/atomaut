/** One brief as the tool writes it. */
export type RenderedBrief = Readonly<{ name: string; text: string }>;

/** What the module a register names exports. */
export type Renderer = Readonly<{ renderedBriefs: () => RenderedBrief[] }>;

/** What settles a sentence's file in one brief: the renderer, and how many of the brief's sentences each file alone holds. */
export type Linking = Readonly<{ renderer: string; tally: ReadonlyMap<string, number> }>;

/** A source file's text as one line, without its comments, with where each of its lines starts in it. */
export type SourceText = Readonly<{ path: string; flat: string; starts: readonly number[] }>;

/** Where a sentence of a brief is written: the file, and its line there, or 0 when no file holds its words. */
export type Written = Readonly<{ source: string; line: number }>;
