import type { TreeRoot } from "../region-paths/tree-root.types.ts";

/** A directory entry of a Region and how many tracked files it reserves. */
export type DirectoryReservation = { entry: string; files: number; };

/** How many tracked files sit under a prefix. */
export type CountUnder = (prefix: string) => number;

/** Whether a Region entry names a tracked directory. */
export type EntryTest = (entry: string) => boolean;

/** One item of a Region, as written, and the paths in it that nothing declared. */
export type UnreadRegionItem = Readonly<{ words: string; paths: readonly string[]; negated: boolean }>;

/** Reads the tracked listing of a checkout, as `git ls-files` prints it. */
export type TrackedListingReader = (checkout: string) => string;

/** Which checkout the top-level directories are read from. */
export type TopLevelWhere = { checkout?: string; };

/** The one seam a test replaces: the tracked listing reader, held where the module reads it. */
export type TrackedListingSeam = { read: TrackedListingReader };

/** The root of the tree a Region's paths are of, as far as it is given, and how the root's files are read when they are not. */
export type DeclaredRegionOptions = Partial<TreeRoot> & { readRootFiles?: () => Set<string> };
