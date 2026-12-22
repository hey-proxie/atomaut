/**
 * Split out of `src/board-snapshot.ts` so both files stay within 500 lines (max-lines burndown).
 * Moved: BoardItem, classifyAbsentReadyRows, defaultRun, fetchReadyIssueNumbers, missingStatusRefusal, numberList, readyRowsMissingStatus, refuseUnaccountedReadyRows. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { REPO } from "./project-identity.ts";
import type { RowsRun } from "./plugins/contracts/code-host-rows.ts";
import { rows } from "./plugins/rows.ts";
import { READY_LABEL } from "./claim-labels.ts";
import { readRowsByLabel } from "./ticket-port/rows-by-label.ts";
import { PROJECT_NUMBER, readTouchedItems } from "./board-snapshot-scope.ts";

// The query that reads one page of the board is the code host's (`boardItemsPageOf` of its `rows`, in `plugins/github/rows/board-rows.ts`, with the reasons for its shape).
export type BoardItem = import("./board-snapshot-scope.ts").BoardItem;

/**
 * Every OPEN issue carrying `ready` -- the independent population #747's floor checks the snapshot
 * against. Read with a PLAIN top-level `repository.issues(labels:)` connection (#5076: it was `gh issue list --label`, a GitHub SEARCH), deliberately never nested inside another
 * connection: the narrowing measured on `fieldValues` (and on `claim-provenance.ts`'s own #683
 * measurement of a nested `timelineItems`) only happens to a connection sharing a budget with sibling
 * rows in the SAME request, and a bare `issues(first: N)` at the top level is not that shape.
 *
 * Same truncation discipline as `ready-label-audit.ts`'s `fetchIssues`: returning exactly `limit` rows
 * is indistinguishable from a truncated result, so that is refused rather than reported as complete.
 *
 * @param [deps]
 * @param deps.run the run
 * @param deps.limit Same truncation discipline as `ready-label-audit.ts`'s `fetchIssues`: returning exactly `limit` rows is indistinguishable from a truncated result, so that is refused rather than reported as complete.
 * @returns
 */
export function fetchReadyIssueNumbers({ run = defaultRun, limit = 500 }: { run?: typeof defaultRun; limit?: number; } = {}): number[] {
  let parsed: unknown[];
  try {
    // #5076: `repository.issues(labels:)`, a connection -- `gh issue list --label` was sent as a GitHub SEARCH, whose allowance the installation spent.
    parsed = readRowsByLabel({ label: READY_LABEL, state: "OPEN", select: "number", repo: REPO, run });
  } catch (cause) {
    throw new Error(`board-snapshot: could not list open ${READY_LABEL} issues from ${REPO} -- refusing `
      + `to guess whether the snapshot's Status coverage is complete. `
      + `${(cause as Error).message}`, { cause });
  }
  if (parsed.length >= limit) {
    throw new Error(`board-snapshot: gh returned exactly the requested limit (${limit}) of open `
      + `${READY_LABEL} issues -- indistinguishable from a truncated result, refusing to check the `
      + `snapshot's Status coverage against a partial population. Raise the limit.`);
  }
  return parsed.map((entry: unknown, position: number) => {
    const number = (entry as { number?: unknown })?.number;
    if (typeof number !== "number") {
      throw new Error(`board-snapshot: ${READY_LABEL}-issue list entry ${position} has no number -- refusing `
        + `to guess. Got: ${JSON.stringify(entry).slice(0, 300)}`);
    }
    return number;
  });
}

/**
 * #747's floor, and #2157's classification of it, in one place -- so `fetchBoardItems` reads as the
 * narrative it is (page the board, report drift, account for every ready row) rather than carrying the
 * classification inline.
 *
 * The discriminating read happens ONLY when there is something to discriminate: `classifyAbsentReadyRows`
 * returns without a request for an empty list, so the clean path still costs exactly the calls it always
 * did.
 *
 * @param items the board's items as the page returned them
 * @param readyNumbers the numbers the ready query returned
 * @param deps the discriminating read's seams
 * @param deps.run how an absent ready row's issue is read
 * @param deps.readTouched how a touched issue is read
 * @param deps.excludeIssueNumber the issue number kept out of the floor
 */
export function refuseUnaccountedReadyRows(items: BoardItem[], readyNumbers: number[], { run, readTouched, excludeIssueNumber }: {
        run: typeof defaultRun; readTouched: typeof readTouchedItems;
        excludeIssueNumber: number | null;
    }) {
  const { absentFromItems, boardedWithoutStatus } =
    readyRowsMissingStatus(items, readyNumbers, excludeIssueNumber);
  const refusal = missingStatusRefusal({
    ...classifyAbsentReadyRows(absentFromItems, { request: run, readTouched }),
    boardedWithoutStatus,
  });
  if (refusal !== null) throw new Error(refusal);
}

export const defaultRun: RowsRun = (args) => rows().runnerWith({})(args);

/**
 * THE FLOOR #747 ADDS. `fieldValues` carries no `totalCount` at all, so nothing inside a single
 * response can ever prove GitHub did not narrow it to fit a budget shared with the OTHER items in the
 * same page -- exactly the shape `claim-provenance.ts` measured on #683's nested `timelineItems`
 * (nodes agreeing with totalCount while both were narrowed together). An independently-derived
 * population -- every open `ready` issue, read by a query that is not nested -- is the only thing that
 * can catch it: pure, so it is driven with real shapes rather than asserted against this file's text.
 *
 * `excludeIssueNumber`, ADDED AFTER A LIVE SELF-TRIP (#891, filed live 2026-09-09, ceo's diagnosis):
 * this floor exists to catch a `ready` row that has silently LOST its Status somewhere -- neglect. It is
 * not that when the row's own filer passed a real `gh issue create -l ready` flag straight through
 * (row-file's own `--ready` sentinel is a SEPARATE, later convention -- see row-file.ts's own #844/#883
 * comments -- and nothing stops a caller using gh's real flag instead), the issue already carried `ready`
 * by the time `gh project item-add` ran, so THIS call's own pre-write snapshot caught the very row it was
 * about to fix and refused, always, on itself -- the #872/#867 self-trip shape recurring through a second
 * door "label lands last" never closed, because it only ever controlled row-file's OWN label-add call.
 * The row currently having its Status set by the call this floor is protecting is not evidence of
 * neglect; it is the reason the call exists. Every OTHER ready row missing its Status is unaffected --
 * this excludes at most the one issue number the caller names, never a class.
 *
 * @param items the list of BoardItem
 * @param readyIssueNumbers the list of number
 * @param [excludeIssueNumber] a row's own Status-setting call must not be refused by the
 *   very absence of Status it is about to fix -- `null` (the default) excludes nothing, for every other
 *   caller (a plain snapshot, an audit) that must still see every row honestly
 * #2157: THE TWO CAUSES COME BACK SEPARATED, because the refusal one level up used to assert the second
 * of them unconditionally and no reader could check it. `statusByNumber.get(n)` answers `undefined` for a
 * row ABSENT from the items connection and `null` for a row PRESENT in it with no Status; `== null` was
 * true for both, and this function's own JSDoc said so in a parenthesis ("including one missing
 * entirely") while the sentence `fetchBoardItems` printed said "This is the snapshot reading short, not
 * the board being wrong".
 *
 * Only `boardedWithoutStatus` is #747's narrowing -- the item was in the page, its `fieldValues` was not.
 * `absentFromItems` is not a fact about `fieldValues` at all: the item was not in the page, which happens
 * for two unrelated reasons that this pure function cannot tell apart and `classifyAbsentReadyRows`
 * decides with a second read. Measured 2026-09-23, both within one hour: #2093, #2092 and #2094 were OPEN
 * with no project item at all (the BOARD was wrong, and every board read had been blind to them for as
 * long as they had existed), while #2093 once boarded took about 25 minutes to appear in this query's own
 * pagination although `issue.projectItems` returned it immediately (the READ was short, in a third way
 * this message had never named). `settle-closed-status.ts`'s `shortReadRefusal` header records the same
 * index lag from its own side, over closed rows, the same morning.
 *
 * @returns `absentFromItems` is every
 *   ready row the items connection did not carry at all; `boardedWithoutStatus` is every ready row it
 *   carried with no Status. Both are refusals -- see `missingStatusRefusal` -- and they are separate
 *   because only one of them is evidence about `fieldValues`, and only one of them is a finding about the
 *   board that a reader can act on.
 */
export function readyRowsMissingStatus(items: BoardItem[], readyIssueNumbers: number[], excludeIssueNumber: number | null = null): { absentFromItems: number[]; boardedWithoutStatus: number[]; } {
  const statusByNumber = new Map(
    items.filter((i) => i.number !== null).map((i) => [i.number, i.status]));
  const absentFromItems: number[] = [];
  const boardedWithoutStatus: number[] = [];
  for (const issueNumber of readyIssueNumbers) {
    if (issueNumber === excludeIssueNumber) continue;
    if (!statusByNumber.has(issueNumber)) absentFromItems.push(issueNumber);
    else if ((statusByNumber.get(issueNumber) ?? null) === null) boardedWithoutStatus.push(issueNumber);
  }
  return { absentFromItems, boardedWithoutStatus };
}

/**
 * #2157: WHICH OF THE TWO A ROW ABSENT FROM THE ITEMS CONNECTION IS -- one request per absent row, and
 * only on the refusal path, so a clean snapshot costs nothing.
 *
 * The discriminator is `readTouchedItems`, already in this repo for #1275 and already the authoritative
 * per-issue read: it names the Project in the request rather than inferring it from an item list (so it
 * cannot be fooled by an item on some OTHER project), and it refuses a `projectItems` list shorter than
 * its own `totalCount` rather than reading it as "not on the board". `gh issue view <n> --json
 * projectItems` answers the same question by hand but carries no project number at all.
 *
 * THIS NEVER SOFTENS THE FLOOR. Both arms still refuse; what changes is that the reader is told which one,
 * and that an off-board row becomes a finding somebody can act on rather than an unanswered question.
 *
 * A FAILED DISCRIMINATING READ IS `undecided`, LOUDLY -- never quietly one arm or the other. The rows go
 * back out with the read's own refusal attached, so the refusal above still fires and still names them,
 * and nobody is told the board is fine on the strength of a read that did not happen.
 *
 * @returns
 */
export function classifyAbsentReadyRows(absentFromItems: number[], { request, readTouched = readTouchedItems }: { request: (args: string[]) => string; readTouched?: typeof readTouchedItems; }): {
    offBoard: number[]; boardedButNotEnumerated: number[]; undecided: number[];
    undecidedReason: string | null;
} {
  const none = { offBoard: [], boardedButNotEnumerated: [], undecided: [], undecidedReason: null };
  if (absentFromItems.length === 0) return none;
  try {
    const { items, notOnBoard } = readTouched(absentFromItems, { request });
    return {
      ...none,
      offBoard: notOnBoard,
      boardedButNotEnumerated: (items.map((i) => i.number).filter((n) => n !== null) as number[]),
    };
  } catch (cause) {
    return { ...none, undecided: absentFromItems, undecidedReason: (cause as Error).message };
  }
}

/**
 * #2157: THE REFUSAL, ONE LINE PER CAUSE, and pure so the sentence itself is driven by fixtures rather
 * than asserted against this file's text.
 *
 * `null` when every ready row is accounted for. Otherwise a refusal naming EACH cause it actually found
 * and no cause it did not -- the defect this row is about was a single sentence that named one mechanism
 * for three populations, and read as reassurance over the one population that was a real board defect.
 *
 * @returns
 */
export function missingStatusRefusal({ offBoard, boardedButNotEnumerated, boardedWithoutStatus, undecided,
  undecidedReason }: {
        offBoard: number[]; boardedButNotEnumerated: number[]; boardedWithoutStatus: number[];
        undecided: number[]; undecidedReason: string | null;
    }): string | null {
  const total = offBoard.length + boardedButNotEnumerated.length + boardedWithoutStatus.length
    + undecided.length;
  if (total === 0) return null;
  const lines = [`board-snapshot: ${total} open ${READY_LABEL} row(s) are not accounted for by this `
    + "snapshot -- refusing to report it as complete."];
  if (offBoard.length > 0) {
    lines.push(`  OFF THE BOARD -- THE BOARD IS WRONG, NOT THIS READ: ${numberList(offBoard)} have no item `
      + `on Project ${PROJECT_NUMBER} at all, so every board read has been blind to them for as long as `
      + "they have existed. Repair is on the BOARD (#2157).");
  }
  if (boardedButNotEnumerated.length > 0) {
    lines.push(`  ON THE BOARD, NOT YET IN THIS QUERY'S PAGES -- THE READ IS SHORT: `
      + `${numberList(boardedButNotEnumerated)} are items on Project ${PROJECT_NUMBER} by their own `
      + "per-issue read, and GitHub's project index had not enumerated them here yet (#2157: measured at "
      + "about 25 minutes behind the write, variable). Nothing to repair -- read again.");
  }
  if (boardedWithoutStatus.length > 0) {
    lines.push(`  IN THIS READ WITH NO STATUS -- THE READ IS SHORT: ${numberList(boardedWithoutStatus)} `
      + "came back as items with no Status (#747: fieldValues has no totalCount to check itself, so this "
      + "is read against an independent population instead).");
  }
  if (undecided.length > 0) {
    lines.push(`  CANNOT TELL off-board from short-read: ${numberList(undecided)} are absent from this `
      + `read and the per-issue read that would say which was refused -- ${undecidedReason}`);
  }
  return lines.join("\n");
}

/** `#1, #2, #3` -- the spelling every line of the refusal below uses. */
function numberList(numbers: number[]) {
  return `#${numbers.join(", #")}`;
}
