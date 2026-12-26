import type { ImporterMap, Reach, SourceText } from "./index.types.ts";

export type Hop = Readonly<{ file: string; via: readonly string[] }>;

export type Walk = Readonly<{ reached: Map<string, Reach>; changed: string; kind: Reach["kind"] }>;

/** The importers of one file, and the file that imports it at `path`. */
export interface ImporterNote { importers: Map<string, string[]>; target: string; path: string }

/** The changed files whose reach is followed, and the test that says which names of a file count as changed. */
export interface ReachingOptions { changed: readonly string[]; followNamers?: (changed: string) => boolean }

/** One changed file whose names are followed in the files that name it. */
export interface NamingSeed { seed: string; sources: readonly SourceText[]; importers: ImporterMap; reached: Map<string, Reach>; followNamers?: (changed: string) => boolean }

/** One walk up the importers of a seed, from its first hop, and what the walk reaches. */
export interface ImporterWalk { seed: string; firstHop: readonly string[]; reached: Map<string, Reach>; kind: Reach["kind"] }
