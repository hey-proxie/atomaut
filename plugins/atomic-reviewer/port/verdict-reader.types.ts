import type { FileHandle } from "node:fs/promises";

import type { JsonVerdict } from "./verdict-json.types.ts";

/** Opens a file to be read. */
export type OpenFile = (path: string) => Promise<FileHandle>;

/** What a file says of itself: the verdict it holds as JSON, or its first line. */
export type FileSaid = Readonly<{ json: JsonVerdict }> | Readonly<{ line: string }>;

/** A file's size and modified time, by which what it says is remembered. */
export type FileStamp = Readonly<{ size: number; mtimeMs: number }>;

/** What was read of a file, and the stamp it had before the read. */
export type Remembered = FileStamp & Readonly<{ said: FileSaid }>;

/** One look at a checkout. */
export type Look<T> = () => Promise<T>;

/** A port's reader of verdict files. */
export type VerdictReader = Readonly<{
  /** What the file at `path`, stamped `stamp`, says: from memory when its stamp is the one remembered, else read. Null when it cannot be read, which is not remembered. */
  saidBy: (path: string, stamp: FileStamp) => Promise<FileSaid | null>;
  remember: (path: string, entry: Remembered) => void;
  /** Forgets every file under `tree` that is not among `kept`. */
  forget: (tree: string, kept?: ReadonlySet<string>) => void;
  /** Runs `look` after every look at `tree` begun before it. */
  inTurn: <T>(tree: string, look: Look<T>) => Promise<T>;
}>;

/** What a read goes through: the memory, and what opens a file. */
export type Reading = Readonly<{ memory: Map<string, Remembered>; openFile: OpenFile }>;
