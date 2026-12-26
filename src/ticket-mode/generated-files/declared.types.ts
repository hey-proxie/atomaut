/** One generated file: its path relative to the repository root, and the shell command a worker runs at that root to rebuild it. */
export type Generated = Readonly<{ path: string; regenerate: string }>;

/** What reading a declaration gave: the files it names, or why it was refused. */
export type Declaration = Readonly<{ ok: true; files: readonly Generated[] }> | Readonly<{ ok: false; reason: string }>;

/** A test of a path, with the words that say why the path is refused when the test holds. */
export type PathRule = readonly [(path: string) => boolean, string];
