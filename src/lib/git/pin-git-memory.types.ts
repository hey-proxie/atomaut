import type { Snapshot } from "./memory-repository.types.ts";

/** The files of a tree before and after a change, each as a `Snapshot`. */
export type SnapshotPair = { before: Snapshot; after: Snapshot };

/** The arguments of an extraction: the folder written into, the commit to read and the paths to take from it. */
export type ExtractRequest = { into: string; ref: string; paths: string[] };
