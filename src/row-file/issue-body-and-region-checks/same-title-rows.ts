/**
 * Is there already an open row with this title in the tracker?
 */
import { rows } from "../../plugins/rows.ts";
import { readUnlessRefused } from "../../ticket-port/rows-by-label.ts";
import type { defaultRun } from "./command-run.ts";
import type { RowNumber } from "./same-title-rows.types.ts";

/**
 * The comparison form of a title: surrounding space trimmed, inner runs of space collapsed, case folded.
 * @param title the title as typed
 */
const comparableTitle = (title: string): string => title.trim().replaceAll(/\s+/g, " ").toLowerCase();

const OPEN_TITLE_READ_LIMIT = 200;

/**
 * The open row in `repository` whose title equals `title` (trimmed, case-folded), as `{ number }`; `null` when there is none; `"unreadable"` when GitHub could not be asked.
 * It is one `gh issue list` call, not a search, because a search spends the installation's allowance. It reads the newest rows, since the check exists for the second copy of a run launched twice; the price is that a twin older than the window is not seen.
 * A closed row is never asked for, because a reopened-and-refiled row is legitimate. An outage is `CANNOT_ASK`, never "no duplicate".
 * @param title the title the row would be filed with
 * @param repository the repository the row is filed in
 * @param run runs a `gh` command and returns its output
 */
export function openRowTitled(title: string, repository: string, run: typeof defaultRun): RowNumber | null | "unreadable" {
  try {
    return openRowAmongNewest(title, repository, run);
  } catch {
    return "unreadable";
  }
}

function openRowAmongNewest(title: string, repository: string, run: typeof defaultRun): RowNumber | null | "unreadable" {
  const open = newestOpenRows(repository, run);
  if (!Array.isArray(open)) return "unreadable";
  const wanted = comparableTitle(title);
  const hit = open.find((row) => typeof row?.title === "string" && comparableTitle(row.title) === wanted);
  return hit ? { number: Number(hit.number) } : null;
}

function newestOpenRows(repository: string, run: typeof defaultRun) {
  const { argumentsRunOf, newestOpenRowsText } = rows();
  const ask = argumentsRunOf(run);
  return JSON.parse(readUnlessRefused({ what: `the ${OPEN_TITLE_READ_LIMIT} newest open rows of ${repository}`, run: ask,
    read: () => newestOpenRowsText({ repo: repository, limit: OPEN_TITLE_READ_LIMIT, run: ask }) }));
}
