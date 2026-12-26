/** What `atomaut` showed when a run ended: its exit code, and what it wrote to each stream. */
export type ProgramRun = { status: number | null; stdout: string; stderr: string };

/** Fills a new scratch directory before a run starts in it. */
export type DirectoryPreparation = (directory: string) => void;

/** A body that runs in a new scratch directory, and what it answers. */
export type ScratchRun<T> = (directory: string) => T | Promise<T>;
