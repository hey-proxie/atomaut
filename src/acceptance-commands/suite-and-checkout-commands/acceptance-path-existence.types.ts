import type { Unreadable } from "../../lib/unreadable.types.ts";

/** Whether a repository path exists on disk. */
export type PathExists = (path: string) => boolean;

/** The seams the path lookups read: whether a path exists, the tree's top-level directories, the row's Region entries, and the tracked files. */
export type PathDependencies = { exists?: PathExists; trackedDirs?: string[]; regionEntries?: string[]; trackedFiles?: string[]; };

/** The seams the Region and same-name lookups read: the row's Region entries and the tracked files. */
export type RegionPathDependencies = { regionEntries?: string[]; trackedFiles?: string[]; };

/** The seams of the whole path refusal: the path lookups, and the checkouts the `cd` checks read: the primary one, read from the host when left out and the failure when it cannot be told, and the built-in one, left out when there is none. */
export type PathsReasonDependencies = PathDependencies & { primaryCheckout?: string | Unreadable; builtInCheckout?: string; };

/** A path a command names that is absent from the checkout, and the command that names it. */
export type AbsentPath = { path: string; command: string; };

/** A path a command names that is absent, with the tracked files that bear its name when the Region excuses it. */
export type UnresolvedPath = { path: string; command: string; twins?: string[]; };

/** The tracked files read once and kept for the rest of the run, or nothing while they have not been read. */
export type TrackedFilesMemo = { files?: string[] };
