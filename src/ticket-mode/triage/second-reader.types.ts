/**
 * Types of `second-reader.ts`.
 */
export type CodexRead = Readonly<{ folder: string; prompt: string; last: string; program: string }>;

/** Work done in a folder. */
export type FolderWork<Answer> = (folder: string) => Promise<Answer>;
