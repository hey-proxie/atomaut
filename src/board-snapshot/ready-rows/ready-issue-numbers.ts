/**
 * The open ready issues, read independently of the board, which the board's items are checked against.
 */

import { READY_LABEL } from "../../claims/claim-labels.ts";
import type { RowsRun } from "../../plugins/contracts/code-host-rows/record-shapes.types.ts";
import { REPO } from "../../project/project-identity.ts";
import { readRowsByLabel } from "../../ticket-port/rows-by-label.ts";
import { defaultRun } from "../default-run.ts";
import type { NumberedEntry, ReadyIssueOptions } from "./ready-issue-numbers.types.ts";

/**
 * Every OPEN issue carrying `ready`, the independent population the floor in `fetchBoardItems` checks the snapshot against. It is read as a plain top-level connection, never nested inside another, because only a connection sharing a budget with sibling rows in the same request is narrowed; a search would spend the installation's own allowance instead.
 * Returning exactly `limit` rows is indistinguishable from a truncated result, so that is refused rather than reported as complete.
 *
 * @param dependencies the seams and the read's limit
 * @param dependencies.run runs a `gh` request and returns its output
 * @param dependencies.limit the most rows the read may return
 * @returns the issue numbers
 */
export function fetchReadyIssueNumbers({ run = defaultRun, limit = 500 }: ReadyIssueOptions = {}): number[] {
  const parsed = readReadyRows(run);
  refuseAtLimit(parsed, limit);
  return issueNumbersOf(parsed);
}

function readReadyRows(run: RowsRun): unknown[] {
  try {
    return readRowsByLabel({ label: READY_LABEL, state: "OPEN", select: "number", repo: REPO, run });
  } catch (error) {
    throw new Error(`board-snapshot: could not list open ${READY_LABEL} issues from ${REPO} -- refusing `
      + `to guess whether the snapshot's Status coverage is complete. `
      + `${(error as Error).message}`, { cause: error });
  }
}

function refuseAtLimit(parsed: unknown[], limit: number): void {
  if (parsed.length >= limit) {
    throw new Error(`board-snapshot: gh returned exactly the requested limit (${limit}) of open `
      + `${READY_LABEL} issues -- indistinguishable from a truncated result, refusing to check the `
      + `snapshot's Status coverage against a partial population. Raise the limit.`);
  }
}

function issueNumbersOf(parsed: unknown[]): number[] {
  return parsed.map((entry: unknown, position: number) => {
    const number = (entry as NumberedEntry)?.number;
    if (typeof number !== "number") {
      throw new TypeError(`board-snapshot: ${READY_LABEL}-issue list entry ${position} has no number -- refusing `
        + `to guess. Got: ${JSON.stringify(entry).slice(0, 300)}`);
    }
    return number;
  });
}
