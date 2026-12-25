import type { readdirSync, readFileSync, writeFileSync } from "node:fs";

/** The text a kept copy is made for: what the target holds now, or null when nothing is there, and the text that will replace it. */
export type TextChange = { previous: string | null; next: string };

/** What one kept copy is written as: its name, the target it is kept beside, and the text it keeps. */
export type CopyWrite = { kept: string; target: string; previous: string };

/** The writer and the logger a kept copy is written with, and the mode it is written in. */
export type CopyWriteSeams = { write: typeof writeFileSync; out: (line: string) => void; mode: number };

/** The seams of a keep: the keep dependencies, and the mode of the copy kept. */
export type KeepPreviousSeams = KeepDependencies & { mode?: number; };

/** The reader, lister, writer, clock and logger a keep uses, each of which defaults to the file system and the process. */
export type KeepDependencies = Readonly<{
  read?: typeof readFileSync;
  readDir?: typeof readdirSync;
  write?: typeof writeFileSync;
  now?: () => Date;
  out?: (line: string) => void;
}>;

/** The question one keep is asked with: the text the target is replaced with, and the mode of the copy kept when one is named. */
export type KeepRequest = { next: string; mode?: number; };
