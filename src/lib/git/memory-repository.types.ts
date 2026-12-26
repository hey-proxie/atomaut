/** A tree's files, path to text. */
export type Snapshot = ReadonlyMap<string, string>;

/** A commit of a `MemoryRepository`: its `sha`, the whole tree it holds, its parents and its message. */
export type Commit = Readonly<{ sha: string; files: Snapshot; parents: readonly string[]; message: string }>;
