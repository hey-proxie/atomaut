import type { CopyPair } from "./board-truth-and-access-readings.types.ts";
import type { ReadText } from "./index.types.ts";

/** How one declared copy compares with its original: the verdict, and the reason in one line. */
export type PairVerdict = { verdict: "same" | "drifted" | "unknown"; why: string; };

/** A declared copy's verdict, with the pair it was judged from. */
export type JudgedCopy = PairVerdict & { pair: CopyPair; };

/** The input of the copy-drift reading: the declared copies read this tick, or `null` when that read could not run. */
export type CopyDriftInput = { pairs: CopyPair[] | null; };

/** Lists the names in a directory, given its path. */
export type ListDirectory = (directory: string) => string[];

/** The roots and file operations `readDeclaredCopies` takes; each is defaulted. */
export type DeclaredCopiesInput = { root?: string; toolRoot?: string; list?: ListDirectory; read?: ReadText; };

/** Where a copy and its original are read from: the project, the tool's tree, and how a file's text is read. */
export type CopyRoots = { root: string; toolRoot: string; read: ReadText; };

/** One declared copy as the header finds it: its original's specifier, its path within the copies directory, and its text. */
export type CopyFile = { original: string; copy: string; copyText: string; };

/** The inputs that find the test a copy says compares it. */
export type CopyComparerInput = { read: ReadText; toolRoot: string; copy: string; copyText: string; };

/** A copy's text with its header block removed, and whether the header was complete. */
export type CopyBodySplit = { body: string; complete: boolean; };
