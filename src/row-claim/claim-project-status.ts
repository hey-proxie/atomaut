/**
 * Moves a row to a Status on its tracker's board. It is a leaf module, so the claim module can load it before any module that loops back to the claim.
 */
import { REPO } from "../project/project-identity.ts";
import { withBoardSnapshot, PROJECT_OWNER, PROJECT_NUMBER } from "../board/board-snapshot.ts";
import { rows } from "../plugins/rows.ts";
import { claimGh, type Tracker } from "./claim-runners-and-vocabulary.ts";

/** The words a claim in a tracker that declares no board says instead of a move, and `runDispatchOrClaim` reads them back to print the line. */
export const NO_BOARD_DECLARED = "no board declared for tracker";

/**
 * Moves an issue's Project Status field, which is only the view, to match the label that is the record: a claim that wrote the label and left Status behind let stale values regenerate.
 * On the first tracker's board it snapshots first, because a single-field Project mutation once dropped every item's Status and only a snapshot made recovery possible; the snapshot covers only the item this edit touches and excludes it from the floor that refuses a board with an open `ready` row lacking Status.
 * It never throws, because "could not ask" and "asked and wrote" must not look the same: a half-applied claim is worse than none, so a failed write is reported with `notOnBoard: false`.
 * A row not on the Project at all is a common, stable state, reported as `notOnBoard: true` and not as a failure; `gh` marks it with "is not an item in project".
 * A tracker that declares no board has no card to move, and the first tracker's board is never the fallback.
 * Another tracker's board gets its own `item-edit` and no snapshot, because the snapshot reads the first tracker's board.
 * @param issueNumber the row whose Status moves
 * @param statusName one of the Project's real Status option names, such as "Ready" or "In progress"
 * @param deps the reads and writes it makes, all optional
 * @param deps.log where the one-line report goes
 * @param deps.snapshot the board snapshot wrapper
 * @param deps.tracker the tracker the row lives in, the first one when absent
 */
export function moveProjectStatus(issueNumber: number, statusName: string,
  { log = (line) => process.stderr.write(`${line}\n`), snapshot = withBoardSnapshot, tracker }: { log?: (line: string) => void; snapshot?: typeof withBoardSnapshot; tracker?: Tracker; } = {}): StatusMove {
  if (tracker !== undefined && tracker.board === undefined) return refusedWithoutBoard(tracker.key, log);
  const url = `https://github.com/${tracker?.repo ?? REPO}/issues/${issueNumber}`;
  return editStatus({ issueNumber, statusName, url, log, snapshot, tracker });
}

type StatusMove = { moved: true; } | { moved: false; reason: string; notOnBoard: boolean; };

function refusedWithoutBoard(key: string, log: (line: string) => void): StatusMove {
  const reason = `${NO_BOARD_DECLARED} \`${key}\` -- the labels are the whole of the claim and there is no card to move`;
  log(`row-claim: ${reason}`);
  return { moved: false, reason, notOnBoard: true };
}

type StatusEdit = { issueNumber: number; statusName: string; url: string; log: (line: string) => void; snapshot: typeof withBoardSnapshot; tracker?: Tracker; };

function editStatus({ issueNumber, statusName, url, log, snapshot, tracker }: StatusEdit): StatusMove {
  const board = tracker?.board ?? { owner: PROJECT_OWNER, number: PROJECT_NUMBER };
  const edit = () => rows().setProjectStatus({ owner: board.owner, projectNumber: board.number, url, status: statusName, run: claimGh });
  const firstBoard = board.owner === PROJECT_OWNER && board.number === PROJECT_NUMBER;
  try {
    if (firstBoard) snapshot(edit, { run: claimGh, log, excludeIssueNumber: issueNumber, touches: issueNumber });
    else edit();
    return { moved: true };
  } catch (error) {
    return failedMove(error, { issueNumber, statusName, log });
  }
}

function failedMove(error: unknown, { issueNumber, statusName, log }: Pick<StatusEdit, "issueNumber" | "statusName" | "log">): StatusMove {
  const message = (error as Error).message;
  const notOnBoard = /is not an item in project/.test(message);
  const reason = `could not move #${issueNumber}'s Status to "${statusName}" -- ${message}`;
  log(`row-claim: ${reason}`);
  return { moved: false, reason, notOnBoard };
}
