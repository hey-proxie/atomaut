/**
 * The writes to a row's board Status and to its label set, on the home tracker's board or on another tracker's.
 */
import { rows } from "../../plugins/rows.ts";
import { REPO } from "../../project/project-identity.ts";
import { moveProjectStatus } from "../../row-claim/claim-writes/claim-project-status.ts";
import { ensureLabelsExist } from "../../row-claim/claim-writes/claim-release-and-decline/label-creation.ts";
import type { Tracker } from "../issue-body-and-region-checks.types.ts";
import { defaultRun } from "../issue-body-and-region-checks/command-run.ts";
import { homeTracker, isSameTracker } from "../title-kind-and-label-refusals/tracker-choice.ts";
import type { EnsureLabelsOptions, MoveStatusOptions, StatusMove } from "./board-writes.types.ts";

/**
 * #4078: THE STATUS MOVE, ON THE TRACKER'S BOARD. The home tracker's is `moveProjectStatus` exactly as it was, with its pre-write snapshot of
 * the home board (#399, #747's floor). Another tracker's board is not that board, and the snapshot reads the home one, so a move on it is the
 * one `item-edit` and its failure, stated rather than guarded by a reading of the wrong board.
 * @param issueNumber the row's issue number
 * @param statusName the status the row moves to
 * @param [deps] the run and the tracker to move on, the home's by default
 * @param [deps.run] the `gh` call, the real one unless a test hands it another
 * @param [deps.tracker] the tracker whose board the move happens on, the home's by default
 * @returns
 */
export function moveTrackerStatus(issueNumber: number, statusName: string, { run = defaultRun, tracker = homeTracker() }: MoveStatusOptions = {}): ReturnType<typeof moveProjectStatus> {
  if (isSameTracker(tracker, homeTracker())) return moveProjectStatus(issueNumber, statusName);
  return moveOnBoardOf(tracker, { issueNumber, statusName, run });
}

function moveOnBoardOf(tracker: Tracker, move: StatusMove): ReturnType<typeof moveProjectStatus> {
  try {
    setStatusOnBoardOf(tracker, move);
    return { moved: true };
  } catch (error) {
    return unmovedStatus(tracker, move, (error as Error).message);
  }
}

function setStatusOnBoardOf({ repo, board }: Tracker, { issueNumber, statusName, run }: Parameters<typeof moveOnBoardOf>[1]): void {
  const code = rows();
  code.setProjectStatus({ owner: board.owner, projectNumber: board.number, url: `https://github.com/${repo}/issues/${issueNumber}`, status: statusName, run: code.argumentsRunOf(run) });
}

function unmovedStatus({ board }: Tracker, { issueNumber, statusName }: Parameters<typeof moveOnBoardOf>[1], message: string): ReturnType<typeof moveProjectStatus> {
  return { moved: false, notOnBoard: /is not an item in project/.test(message),
    reason: `could not move #${issueNumber}'s Status to "${statusName}" on ${board.owner}/projects/${board.number} -- ${message}` };
}

/**
 * `ensureLabelsExist` creates labels in the home repository only, so a row filed in another repository would be refused its `lane:*`, `ready` and `backlog` labels by `gh issue edit --add-label`. The home repository keeps `ensureLabelsExist` as it was.
 * @param labels the label names to ensure
 * @param deps the `gh` call and the repository the labels are ensured in
 * @param deps.run the `gh` call, the real one unless a test hands it another
 * @param deps.repo the repository, the home one by default
 */
export function ensureLabelsOn(labels: string[], { run = defaultRun, repo: repository = REPO }: EnsureLabelsOptions = {}) {
  if (repository === REPO) return ensureLabelsExist(labels);
  const code = rows();
  for (const label of labels) code.ensureLabelIn({ repo: repository, name: label, run: code.argumentsRunOf(run) });
}

/**
 * The one write of a row's whole label list in this file: one request that sets it (`setRowLabels`). The promotion and the spec review's warning both go through it.
 * @param run the `gh` call, the real one unless a test hands it another
 * @param issueNumber the row's issue number
 * @param labels the whole label list the row must carry
 */
export function writeLabelSet(run: typeof defaultRun, issueNumber: number, labels: string[]): void {
  const code = rows();
  code.setRowLabels({ repo: REPO, number: issueNumber, labels, run: code.argumentsRunOf(run) });
}
