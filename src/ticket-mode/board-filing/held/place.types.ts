/** Where a finding or a ticket is about: the files it names, the names it quotes and its other paths (`place.ts`). */
export type Place = Readonly<{ files: readonly string[]; names: readonly string[]; paths: readonly string[] }>;

/** The file and the other path two places share. */
export type SharedPaths = Readonly<{ file: string; path: string }>;

/** The three marks two places share. */
export type SharedMarks = SharedPaths & Readonly<{ name: string }>;
