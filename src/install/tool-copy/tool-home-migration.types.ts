import type { Warn } from "../migration/index.types.ts";

/** What the move to the new home is given: the machine's home, the bin directory of the command, and where warnings go. */
export type HomeMoveSeams = { home: string; binDir: string; warn: Warn };

/** The two homes of the move and the bin directory of the command, which the command's re-pointing reads. */
export type ShimPaths = { oldDir: string; newDir: string; binDir: string };

/** What re-pointing the command is given: the two homes, the bin directory, and where warnings go. */
export type ShimSeams = ShimPaths & { warn: Warn };
