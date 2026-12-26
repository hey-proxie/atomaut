import type { FileHandle } from "node:fs/promises";

/** Where ticket mode has read to. Inode 0 is no file yet: whichever appears first is read from its start. */
export type Cursor = Readonly<{ inode: number; offset: number }>;

/** The queue and the cursor kept in it. */
export type Paths = Readonly<{ queuePath: string; cursorPath: string }>;

/** The complete lines one look found, and `commit`, which moves the cursor past them. */
export type Tail = Readonly<{ lines: readonly string[]; commit: () => Promise<void> }>;

/** The lines a look found and where the cursor goes for them. */
export type Found = Readonly<{ lines: readonly string[]; to: Cursor }>;

export type Opened = Readonly<{ handle: FileHandle; inode: number; size: number }>;

/** Where a look of the queue starts: the queue, the file open on it, and the cursor it reads from. */
export type FindFrom = Readonly<{ queuePath: string; current: Opened | null; cursor: Cursor | null }>;
