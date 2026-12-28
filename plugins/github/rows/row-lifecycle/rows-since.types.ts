import type { Page, RowsHelpers, RowsRun as Run, SinceRead } from "../../../../src/plugins/contracts/code-host-rows/record-shapes.types.ts";
import type { AsyncRowsRun as AsyncRun } from "../../../../src/plugins/contracts/code-host-rows-facts.types.ts";
import type { Pool } from "./rows-by-label.types.ts";

/** The arguments of `readRowsSinceAsync`. */
export type ReadRowsSinceAsyncArguments = { ask: SinceRead; run: AsyncRun };

/** Anything that carries the window cut of a read. */
export type WindowCutShortCarrying = { WindowCutShort: CutShort };

/** The `gh` argument list of one page of a read. */
export type PageCall = { args: string[] };

/** What `pageWalk` answers. */
export type PageWalkResult = { first: string[]; fold(raw: string): { rows: any[] } | { args: string[] } };

/** The rows a page walk has read, and how many pages it read. */
export type WalkedRows = { rows: any[]; pagesRead: number };

/** The arguments of `foldPage`. */
export type FoldPageArguments = { ask: SinceRead; rows: any[]; page: Page; pagesRead: number; };

/** What `foldPage` answers. */
export type FoldPageResult = { rows: any[]; next: string | null; };

/** Anything that carries a list of nodes, which may be missing. */
export type NodesCarrying = { nodes?: unknown; };

/** The arguments of `readMergedPullRequests`. */
export type ReadMergedPullRequestsArguments = {
  repo: string; select: string; run: Run; window: { since: string; maxPages?: number; } | { newest: number; }; base?: string;
};

/** The dependencies of a read of rows since a moment: the pool and the window cut. */
export type RowsSinceDependencies = { pool: Pool; WindowCutShort: CutShort; };

/** The arguments of `newestMergedOf`. */
export type NewestMergedOfArguments = { ask: SinceRead; run: Run; base?: string };

/** The arguments of `readRowsSince`. */
export type ReadRowsSinceArguments = { ask: SinceRead; run: Run; log?: (line: string) => void; };

/** The error a window longer than its pages throws: core's class (`RowsHelpers.WindowCutShort`), so a caller's `instanceof` finds it. */
export type CutShort = RowsHelpers["WindowCutShort"];
