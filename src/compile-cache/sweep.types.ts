import type { Stats } from "node:fs";

/** A folder of the cache that a read is made over: its path, and the inode it had when it was found */
export type FolderRef = Readonly<{ path: string; ino: number }>;

/** A folder of the cache that is there: its path, and its `lstat` */
export type FolderAt = Readonly<{ path: string; info: Stats }>;
