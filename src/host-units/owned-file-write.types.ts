import type { chmodSync, mkdirSync, renameSync, writeFileSync } from "node:fs";

/** What one owned file is written as: the file to replace, the mode and text it holds, and the file system calls that write it. */
export type OwnedFileWrite = { target: string; mode: number; text: string; mkdir: typeof mkdirSync; write: typeof writeFileSync; chmod: typeof chmodSync; rename: typeof renameSync; };
