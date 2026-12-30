/**
 * This file must stay pure of `gh`: it imports nothing whose closure carries a token, so `moveStatus` is injected and the entry points supply it. RESTING_STATUS comes from board-status-health.ts, the one module that spells its rule, and that module is pure of `gh` too.
 */
import { RESTING_STATUS } from "../board-snapshot/board-status-health.ts";
import type { LogLine, MoveToRestingInput, Refusal, RefuseMoveInput, SettleFromStatusInput, SettleOutcome, SettleStatusDependencies, StatusRead, StatusReader, UnsettledVerdict } from "./settle-closed-status.types.ts";

export const PROJECT_UNREADABLE = "project-unreadable";

/**
 * THE BRIDGE'S WHOLE DECISION, PURE: a run is DEGRADED -- not failed -- only when it has refusals and EVERY one
 * is `project-unreadable`. `other` names the refusals that still fail the run; empty refusals are neither.
 * @param unsettled the refusals the run collected
 */
export function unsettledVerdict(unsettled: Refusal[]): UnsettledVerdict {
  const other = unsettled.filter((r) => r.cause !== PROJECT_UNREADABLE);
  return { degraded: unsettled.length > 0 && other.length === 0, other };
}

/**
 * #1227: MOVES A CLOSED ROW'S PROJECT STATUS TO `Done`, IN THE SAME ACT AS THE CLOSE.
 *
 * `row-claim` writes `In progress` on claim and nothing wrote the resting state, so the board refilled
 * with closed rows at a live Status **at the rate the org closes rows** -- measured during #1223/#1224 at
 * roughly one per twenty minutes. Two backfills cleared 316; neither closed the loop, because **a guard
 * that detects and a write that prevents are different things.**
 *
 * A Status read that fails refuses with its cause and the move is never tried: in CI the Project is unreadable until it is transferred, and the move would spend a second failed read per row.
 *
 * NEVER THROWS and never affects the close's outcome, the same trade `stripClaimLabels` makes: a row that
 * closed with a stale Status is strictly better than one left open because a board write failed.
 *
 * THE THREE OUTCOMES ARE DISTINCT, per ceo's 2026-09-08 ruling on `moveProjectStatus` itself: "'could not
 * ask' and 'asked and wrote' must not look the same, and a half-applied claim is worse than none."
 *
 * #1360: A ROW ALREADY AT `Done` ISSUES NO MOVE. Measured 2026-09-13 15:23Z: one sweep re-wrote Done for #1298,
 * #1292 and #1271, each already Done, and the account's GraphQL pool hit zero that afternoon. `currentStatus`
 * answers from data the caller ALREADY HOLDS -- the process's board snapshot -- never from a new read per row,
 * which would spend the same budget the skip exists to save. It is injected, like `moveStatus`, because the
 * snapshot's module carries a token into any test that imports it (`board-snapshot.ts`'s own header).
 * `null` means "not known", and an unknown Status is moved exactly as before: skipping on a guess would leave
 * a closed row at a live Status, which is the defect #1227 exists to prevent.
 *
 * #2081: `prefix` NAMES WHICH PATH DID THE WORK, and defaults to the one both close paths have always
 * logged. `close-rows-sweep.ts`'s own header states the rule -- "which path did the work is a fact about
 * the pipeline's health" -- and this line was the one place it could not be honoured: the sweep prints
 * `SWEEP:` for everything it decides and `CLOSE-ROWS:` for everything settled here. A log that cannot tell the two paths apart cannot say which one is doing the work.
 *
 * @param rowNumber the closed row whose Status is settled
 * @param given the callbacks and the log prefix the move is made with
 * @param given.moveStatus writes the resting Status and says whether it moved, or why not
 * @param given.currentStatus reads the row's Status, or null when it is not known
 * @param given.log writes one line for each outcome
 * @param given.prefix names the path that did the work, at the start of each line
 * @returns `settled` is whether the row's Status is SETTLED -- moved, or not on the board so
 *   there is none to move -- and `refused` is empty then. A refused move carries its classified refusal there: a caller that discards it reports a
 *   repair that did not happen (both close-rows paths exited 0 with no Status moved until #1299), and a caller
 *   that cannot see its cause fails every CI run on a token that cannot read the Project.
 */
export function settleClosedStatus(rowNumber: number, { moveStatus, currentStatus = () => null, log = console.log,
  prefix = "CLOSE-ROWS" }: SettleStatusDependencies): SettleOutcome {
  const read = readStatusOrFailure(rowNumber, currentStatus);
  if ("failure" in read) return refuseMove({ rowNumber, reason: read.failure, log, prefix });
  return settleFromStatus({ rowNumber, status: read.status, moveStatus, log, prefix });
}

function readStatusOrFailure(rowNumber: number, currentStatus: StatusReader): StatusRead {
  try {
    return { status: currentStatus(rowNumber) };
  } catch (error) {
    return { failure: `could not read #${rowNumber}'s Status before moving it to "${RESTING_STATUS}" -- `
      + `${(error as Error).message}` };
  }
}

function settleFromStatus({ rowNumber, status, moveStatus, log, prefix }: SettleFromStatusInput): SettleOutcome {
  if (status === RESTING_STATUS) return logSettled(`${prefix}: #${rowNumber} Status is already ${RESTING_STATUS} -- no move.`, log);
  return moveToResting({ rowNumber, moveStatus, log, prefix });
}

function moveToResting({ rowNumber, moveStatus, log, prefix }: MoveToRestingInput): SettleOutcome {
  const result = moveStatus(rowNumber, RESTING_STATUS);
  if (result.moved) return logSettled(`${prefix}: #${rowNumber} Status -> ${RESTING_STATUS}.`, log);
  if (result.notOnBoard) return logSettled(`${prefix}: #${rowNumber} is not on the Project -- no Status to move.`, log);
  return refuseMove({ rowNumber, reason: result.reason, log, prefix });
}

function logSettled(line: string, log: LogLine): SettleOutcome {
  log(line);
  return { settled: true, refused: [] };
}

function refuseMove({ rowNumber, reason, log, prefix }: RefuseMoveInput): SettleOutcome {
  log(`${prefix}: #${rowNumber} CLOSED but Status NOT moved -- ${reason}`);
  return { settled: false, refused: [{ row: rowNumber, cause: refusalCause(reason), message: reason }] };
}

/**
 * WHY A MOVE WAS REFUSED, CLASSIFIED WHERE THE REFUSAL IS MADE -- never re-read from log text at the exit.
 *
 * `project-unreadable` is GitHub's `NOT_FOUND` for the Project itself: CI's token cannot read the user-owned
 * Project until the transfer (#546), so every move in CI is refused with it (trunk run 34769927592, `02ae7420`,
 * four rows, one message). Anchored on the GraphQL error's own shape, `NOT_FOUND (<owner>.projectV2)`, so a
 * NOT_FOUND for anything else -- a repository, an item -- stays `other`.
 * @param message the refusal's reason, as `moveProjectStatus` reported it
 */
export function refusalCause(message: string): Refusal["cause"] {
  return /NOT_FOUND \(\w+\.projectV2\): Could not resolve to a ProjectV2 with the number \d+/.test(message)
    ? PROJECT_UNREADABLE : "other";
}
