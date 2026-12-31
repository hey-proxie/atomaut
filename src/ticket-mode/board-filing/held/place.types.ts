/** Where a finding or a ticket is about: the files it names, the names it quotes and its other paths (`place.ts`). */
export type Place = Readonly<{ files: readonly string[]; names: readonly string[]; paths: readonly string[] }>;

/** A run of backticks: where it starts and how long it is. */
export type BacktickRun = Readonly<{ at: number; length: number }>;

/** A paragraph's code spans, and the paragraph with each masked. */
export type CodeSpans = Readonly<{ spans: readonly string[]; masked: string }>;

/** While runs of backticks are paired: the nearest later run of each length, and the run that closes each. */
export type RunLinks = Readonly<{ later: Map<number, number>; closing: Map<number, number> }>;

/** The three marks two places share. */
export type SharedMarks = Readonly<{ file: string; name: string; path: string }>;
