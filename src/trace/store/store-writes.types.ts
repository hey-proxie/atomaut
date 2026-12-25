import type { TraceEvent } from "./event-types.ts";

/** What a store file holds: its lines, the ids among them, the lines a rewrite removes, and how many of those are of each kind. */
export type StoreCount = { lines: number; distinct: number; removed: number; byKind: Record<string, number>; };

/** Where a rewrite is, for a test that must append as the other writer would: after the file is read, after the temp file is written, after the rename. */
export type RewriteStage = "scanned" | "written" | "renamed";

/** Is called at each stage of a rewrite, so a test can append at that stage. */
export type RewriteHook = (stage: RewriteStage) => void;

/** What a rewrite takes, each field optional: text to add as if appended, whether to count without writing, and the hook each stage calls. */
export type RewriteSettings = { appended?: string; dryRun?: boolean; during?: RewriteHook; };

/** What one rewrite takes: all of its fields. */
export type RewriteOptions = { appended: string; dryRun: boolean; during: RewriteHook; };

/** The handle `renamingOver` gives: a way to put the temp file in the store's place, and whether that happened. */
export type SwapHandle = { putInPlace: () => void; renamed: () => boolean; };

/** The file a pass reads, the temp file it writes, and the rename that puts that in the store's place. */
export type Pass = { fd: number; temp: string; putInPlace: () => void; };

/** The last copy of each id a pass has met (`line` is not held on a dry run), and the earlier copies it dropped, counted by kind. */
export type Copies = { kept: Map<string, { kind: string; line: Buffer | null; }>; dropped: Map<string, number>; dryRun: boolean; };

/** What `compactStore` takes: the store's file, whether to stop after counting, and the time the backup's date is taken from. */
export type CompactStoreInput = { store: string; dryRun: boolean; now?: number; };

/** What `keepCopies` takes: the text to add as if appended, and the hook each stage calls. */
export type KeepCopiesInput = { appended: string; during: RewriteHook; };

/** What `writeTemporary` takes: how many bytes of the old file were read, and the hook each stage calls. */
export type WriteTemporaryInput = { scanned: number; during: RewriteHook; };

/** What `writeLate` takes: where the late bytes start, and the hook each stage calls. */
export type WriteLateInput = { from: number; during: RewriteHook; };

/** What `swapIn` takes: how many bytes of the old file are accounted for, and the hook each stage calls. */
export type SwapInInput = { consumed: number; during: RewriteHook; };

/** A store an append goes to: its file, its events, the position of each id, and the ids a light run only parsed for their ids. */
export type AppendTarget = { path: string; events: TraceEvent[]; at: Map<string, number>; unparsed?: Set<string>; };

/** How many events an append added, how many superseded a stored copy, and how many were skipped as identical. */
export type AppendCounts = { added: number; superseded: number; skipped: number; };

/** The events of a store and the position of each id among them. */
export type EventIndex = { at: Map<string, number>; events: TraceEvent[]; };
