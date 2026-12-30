/** The edges among the runs still to finish: the keys each waits on (`after`) and the keys that wait on each (`before`), in key order. */
export type Graph = Readonly<{ keys: readonly string[]; after: ReadonlyMap<string, readonly string[]>; before: ReadonlyMap<string, readonly string[]> }>;

/** The length of the longest chain through a run, by its key. */
export type KeyLength = (key: string) => number;
