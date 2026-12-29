/**
 * Every item on the board, page by page, checked before anything is made of it.
 */

import type { RowsRun } from "../plugins/contracts/code-host-rows/record-shapes.types.ts";
import { rows } from "../plugins/rows.ts";
import type { BoardItemsDependencies } from "./board-items-read.types.ts";
import { PROJECT_NUMBER, PROJECT_OWNER } from "./board-project.ts";
import { reportContradictions, reportVocabularyDrift } from "./board-state-warnings.ts";
import { defaultRun } from "./default-run.ts";
import { graphqlErrorFromFailedRun } from "./graphql-error-reading.ts";
import { parsePage } from "./item-page-parsing.ts";
import type { PageReading } from "./item-page-parsing.types.ts";
import { fetchReadyIssueNumbers } from "./ready-rows/ready-issue-numbers.ts";
import { refuseUnaccountedReadyRows } from "./ready-rows/ready-row-floor.ts";
import { readTouchedItems } from "./touched-item-reading.ts";
import type { BoardItem } from "./touched-item-reading.types.ts";

/**
 * Every item currently on the board, paginated. It throws if `gh` fails or answers with a shape it does not recognise, because a partial or empty list would let a snapshot claim completeness it did not earn.
 * A GraphQL error is read from the failed process's stdout, since `gh`'s own exit message never carries the API's answer and the same message fits a missing permission, a wrong project number or a rejected query.
 * A ready row that comes back with no Status is refused: `fieldValues` is nested in `items`, which GitHub can narrow to a shared budget without reporting it, so only an independent population can catch a truncated read. The refusal names the cause it found, since a ready row absent from the pages is either off the board or not yet indexed.
 * Status contradictions are reported rather than refused, because a refusal would brick every snapshot and row-filing until somebody repaired the board by hand. Every page carries the same Status option list, so the first one that answers is the answer.
 *
 * @param dependencies the seams, all optional
 * @param dependencies.run runs a `gh` request and returns its output
 * @param dependencies.fetchReady lists the open ready issue numbers
 * @param dependencies.readTouched the per-issue read, injected so a test never reaches the real `gh`
 * @param dependencies.excludeIssueNumber the issue whose own Status is being set, kept out of the floor, or left out
 * @returns the board's items
 */
export function fetchBoardItems({ run = defaultRun, fetchReady = fetchReadyIssueNumbers,
  readTouched = readTouchedItems, excludeIssueNumber }: BoardItemsDependencies = {}): BoardItem[] {
  const pages = readAllBoardPages(run);
  const items = pages.flatMap((page) => page.items);
  const statusOptions = pages.find((page) => page.statusOptions !== null)?.statusOptions ?? null;
  reportVocabularyDrift(statusOptions);
  refuseUnaccountedReadyRows(items, fetchReady({ run }), { run, readTouched, excludeIssueNumber });
  reportContradictions(items);
  return items;
}

function readAllBoardPages(run: RowsRun): PageReading[] {
  let page = parsePage(readBoardPageRaw(null, run));
  const pages = [page];
  while (page.hasNextPage) {
    page = parsePage(readBoardPageRaw(page.endCursor, run));
    pages.push(page);
  }
  return pages;
}

function readBoardPageRaw(cursor: string | null, run: RowsRun): string {
  try {
    return rows().boardItemsPageOf({ owner: PROJECT_OWNER, number: PROJECT_NUMBER, cursor, run });
  } catch (error) {
    const graphqlDetail = graphqlErrorFromFailedRun(error);
    throw new Error(`board-snapshot: could not read Project ${PROJECT_NUMBER} items -- refusing to `
      + `snapshot a partial board. ${graphqlDetail ?? (error as Error).message}`, { cause: error });
  }
}
