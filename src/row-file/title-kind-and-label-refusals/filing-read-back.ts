/**
 * What a fresh read of the filed row confirms: its number, its board Status, and which of the records the filing wrote did not land.
 */
import { PROJECT_NUMBER } from "../../board-snapshot/board-project.ts";
import { rows } from "../../plugins/rows.ts";
import { filedByLine } from "../../row-claim/command/claim-status-report/claimed-row-line.ts";
import { boardItemOf } from "../../ticket-port/project-membership.ts";
import { defaultRun } from "../issue-body-and-region-checks/command-run.ts";
import type { FetchBoardStatusOptions, FilingExpectation, FilingReadBack } from "./filing-read-back.types.ts";
import { isSameLabel } from "./label-arguments.ts";
import { homeTracker } from "./tracker-choice.ts";

/**
 * The issue number from `gh issue create`'s own stdout, a bare URL, on success. `null` for anything that does not end in `/issues/<digits>`, so a caller can tell
 * "filed, but I could not read back what number it got" from a genuine number, rather than guessing.
 * @param output the command's stdout
 * @returns the issue number, or null when the output does not end in one
 */
export function issueNumberFromUrl(output: string): number | null {
  const match = /\/issues\/(\d+)\s*$/.exec(output.trim());
  return match ? Number(match[1]) : null;
}

/**
 * Whether a fresh read-back confirms every record this filing wrote: the board label, the lane labels, the Filed-by line, the milestone and the Project Status.
 * Named, not just a boolean, since a reader fixing a half-boarded row needs to know which did not stick. A flag `gh` accepts is not evidence the field is set, so only a fresh read of the filed row says whether it landed.
 * @param after the filed row as read back
 * @param after.labels the labels the row has now
 * @param after.body the row's body, or null
 * @param after.boardStatus the row's Project Status, or null when it is not on the board
 * @param after.milestone the row's milestone, or null
 * @param expected what the filing was meant to write
 * @param expected.session the session the Filed-by line names, or null for a row someone else filed (`--board=`), whose Filed-by line this act did not write
 * @param expected.label the board label
 * @param expected.status the Project Status option name
 * @param expected.laneLabels the lane labels the Region derives
 * @param expected.milestone the milestone, or null when none was set
 * @param expected.releaseLabel the out-of-release label, if the filing wrote one
 * @param expected.kindLabel the defect label, if the filing wrote one; it is the mark that makes the closing pull request owe a `Class:` line
 * @param expected.projectNumber the board the filing was added to, the home board by default
 * @returns the fields that did not land, empty when everything is confirmed
 */
export function unverifiedFilingFields(after: FilingReadBack, expected: FilingExpectation): string[] {
  return [...unlandedLabelFields(after, expected), ...unlandedSessionField(after, expected),
    ...unlandedMilestoneField(after, expected), ...unlandedBoardStatusField(after, expected)];
}

function unlandedLabelFields(after: FilingReadBack, expected: FilingExpectation): string[] {
  const missing = [];
  if (!after.labels.includes(expected.label)) missing.push(`the \`${expected.label}\` label`);
  if (!isLabelLanded(after.labels, expected.releaseLabel)) missing.push(`the \`${expected.releaseLabel}\` label`);
  if (!isLabelLanded(after.labels, expected.kindLabel)) missing.push(`the \`${expected.kindLabel}\` label`);
  const missingLanes = expected.laneLabels.filter((label) => !after.labels.includes(label));
  if (missingLanes.length > 0) missing.push(`${missingLanes.map((label) => `\`${label}\``).join("/")} label(s)`);
  return missing;
}

function unlandedSessionField(after: FilingReadBack, expected: FilingExpectation): string[] {
  const isSessionMissing = expected.session !== null && (after.body === null || filedByLine(after.body) !== expected.session);
  return isSessionMissing ? ["the Filed-by line"] : [];
}

function unlandedMilestoneField(after: FilingReadBack, expected: FilingExpectation): string[] {
  if (expected.milestone === null || after.milestone === expected.milestone) return [];
  return [after.milestone === null
    ? "the milestone"
    : `the milestone (reads "${after.milestone}", not "${expected.milestone}")`];
}

function unlandedBoardStatusField(after: FilingReadBack, expected: FilingExpectation): string[] {
  if (after.boardStatus === expected.status) return [];
  const board = expected.projectNumber ?? PROJECT_NUMBER;
  return [after.boardStatus === null
    ? `Project ${board} membership`
    : `Project ${board} Status (reads "${after.boardStatus}", not "${expected.status}")`];
}

/**
 * Whether a label the filing was to write is on the read-back row; an absent label (left out) is nothing to confirm, so it counts as landed.
 * @param labels the read-back row's labels
 * @param label the label the filing was to write, if any
 * @returns whether it is on the row
 */
function isLabelLanded(labels: string[], label?: string): boolean {
  if (label === undefined) return true;
  return labels.some((each) => isSameLabel(each, label));
}

/**
 * Is the issue on this tracker's board, and what Status does it carry? A single targeted GraphQL read of the one issue this filing just created, not a walk of the whole board.
 * The read pages through all the issue's project items, since `--board=` writes on it and a first page of ten once missed an item at position eleven; the board is its owner and its number together, since two trackers may each have a Project 1.
 * @param issueNumber the number of the issue just created
 * @param options the runner and the tracker whose board is read
 * @param options.run the runner that reads the board
 * @param options.tracker the tracker whose board is read, the home tracker by default
 * @returns the Status option name, or `null` if the issue is not on this tracker's Project at all
 */
export function fetchIssueBoardStatus(issueNumber: number, { run = defaultRun, tracker = homeTracker() }: FetchBoardStatusOptions = {}): string | null {
  return boardItemOf(issueNumber, rows().argumentsRunOf(run), tracker)?.fieldValueByName?.name ?? null;
}
