import type { GhRun, LineSink } from "../../index.types.ts";

/** The options of `withPagedFiles`: how `gh` is run, the file the paged lists are cached in, and where the notes go. */
export type PagedFilesOptions = { run: GhRun; cachePath?: string; log?: LineSink; };

/** The options of `pageFilesOf`: how `gh` is run, and where the notes go. */
export type PageFilesOptions = { run: GhRun; log: LineSink; };

/** The paged file lists of the truncated pull requests, by pull request, and the entries to keep in the cache. */
export type PagedLists = { paged: Map<unknown, string[] | null>; stored: Record<string, string[]>; };

/** One pull request's paged file list, or `null` when it could not be read whole, and the cache entry to keep for it. */
export type PagedListEntry = { files: string[] | null; entry: Record<string, string[]>; };
