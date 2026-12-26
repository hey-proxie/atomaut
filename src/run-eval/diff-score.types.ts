/**
 * Types of `diff-score.ts`: a diff as read, file by file, and where that reading stands between two lines.
 */

/** A diff, read: each file it changes (as compared, see `comparedPath`) with its changed lines, `+text` or `-text`, trimmed. */
export type ReadDiff = ReadonlyMap<string, readonly string[]>;

/** Where the reading of a diff stands: the changed lines of the file the last header named, and whether a hunk is open. */
export type DiffReadState = { lines: string[] | null; inHunk: boolean };
