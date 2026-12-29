/** Types of window-reads. */

import type { AsyncRowsRun } from "../code-host-rows-facts.types.ts";
import type { ListedRow, SelectedRow } from "./answer-shapes.types.ts";
import type { Page, RowsRun, SinceRead } from "./record-shapes.types.ts";

/** The paged reads of the rows and merges since a time. */
export interface RowsWindowReads {
  /**
   * The `gh` arguments of one page of a window read.
   * @param ask the window read the page belongs to
   * @param after the cursor the page begins after, or `null` for the first page
   */
  sincePageArguments(ask: SinceRead, after: string | null): string[];
  isSinceRead(arguments_: readonly string[]): boolean;
  /**
   * One page, parsed. A payload that is not a connection THROWS: "could not read" is never an empty page.
   * @param raw the answer of the page, as text
   * @param ask the window read the page belongs to
   */
  parsePage(raw: string, ask: SinceRead): Page;
  /**
   * Folds one page into the rows so far; `next` is the cursor of the page still to read, or `null` when the read is whole. Throws the helpers' `WindowCutShort` when the window is too long.
   * @param request the page to fold in
   * @param request.ask the window read the page belongs to
   * @param request.rows the rows read so far
   * @param request.page the page to fold in
   * @param request.pagesRead how many pages have been read so far
   */
  foldPage(request: { ask: SinceRead; rows: SelectedRow[]; page: Page; pagesRead: number }): { rows: SelectedRow[]; next: string | null };
  readRowsSince(request: { ask: SinceRead; run: RowsRun; log?: (line: string) => void }): SelectedRow[];
  /**
   * {@link RowsWindowReads.readRowsSince} for a caller that holds an ASYNC `run` (the chairman's watch, contract 1.11): every page through that run, the rows in the shape `gh <kind> list --json` gave. REJECTS as the run does, and as the window is cut short.
   * @param request the window to read
   * @param request.ask the window read to make
   * @param request.run the asynchronous runner the pages are read through
   */
  readRowsSinceAsync(request: { ask: SinceRead; run: AsyncRowsRun }): Promise<ListedRow[]>;
  /**
   * A node in the shape `gh <kind> list --json` gave: a connection property (`{ nodes: [...] }`) is its array.
   * @param node the node to read
   */
  asListJson(node: Record<string, unknown>): Record<string, unknown>;
  /**
   * The pull requests merged, with the fields asked, in `gh pr list --json` shape.
   * @param request the pull requests to read
   * @param request.repo the repository, as `owner/name`
   * @param request.select the GraphQL fields to ask for
   * @param request.run the runner the read is made with
   * @param request.window the time the merges must be at or after, with how many pages to read, or the newest merges to read
   * @param request.base the branch the pull requests merged into, when not the default
   */
  readMergedPullRequests(request: { repo: string; select: string; run: RowsRun; window: { since: string; maxPages?: number } | { newest: number }; base?: string }): Record<string, unknown>[];
}
