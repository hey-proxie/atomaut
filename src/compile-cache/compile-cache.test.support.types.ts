import type { CommandDependencies } from "./command.types.ts";

/** A temporary home and cache folder a case runs over, with the seams it was given and the pauses it took */
export type Host = { home: string; root: string; deps: CommandDependencies; pauses: number[] };

/** The entries of a folder a case makes, each with its age in days, and when the folder was last written */
export type FolderSpec = { entries: Record<string, number>; written?: number };
