/**
 * The types of `trace-merged-paths.ts`: the inputs of reading the changed paths of merged pull requests, and the sections they are read from.
 */

/** The checkout, the repository of the rows and the window the changed paths are read for. */
export type MergePathsRead = { checkout: string; rowRepo: string; since: number; };

/** The changed paths of the merged pull requests, and the note that says why none were read. */
export type MergePathsResult = { paths: Map<string, string[]>; note: string | null; };

/** Where the sections of a git log are kept while they are read: the repository, the commits seen and the paths found. */
export type MergeSectionSink = { rowRepository: string; seen: Set<string>; paths: Map<string, string[]>; };
