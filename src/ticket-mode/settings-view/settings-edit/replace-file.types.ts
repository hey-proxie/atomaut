import type { FileSystem } from "../settings-edit.types.ts";

/** What a whole-file replacement is given: the file operations, the file, and its new text and mode. */
export type Replacement = Readonly<{ fs: FileSystem; path: string; text: string; mode: number }>;
