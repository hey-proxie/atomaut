/**
 * Boards a row: the board add, the Status move and the labels, then a fresh read-back that confirms each record landed.
 */
import { attempt } from "../../lib/attempt.ts";
import { rows } from "../../plugins/rows.ts";
import { fetchLabels as fetchIssueLabels } from "../../row-claim.ts";
import { defaultRun, type Tracker } from "../issue-body-and-region-checks.ts";
import { fetchIssueBoardStatus, homeTracker, unverifiedFilingFields } from "../title-kind-and-label-refusals.ts";
import { ensureLabelsOn, moveTrackerStatus } from "./board-writes.ts";

export type BoardingFiling = {
  issueNumber: number; url: string; boarding: { label: string; status: string; };
  session: string | null; laneLabels: string[]; milestone: string | null;
  releaseLabel?: string | null; kindLabel?: string | null; lead?: string; tracker?: Tracker;
};

export type BoardingSteps = {
  run: typeof defaultRun; fetchBoardStatus: typeof fetchIssueBoardStatus;
  fetchLabels: typeof fetchIssueLabels; moveStatus: typeof moveTrackerStatus;
  ensureLabels: typeof ensureLabelsOn;
};

/**
 * Boards the freshly created issue: sets its Status, then adds the board and lane labels, and finally reads all three records back.
 * The label goes on last, and that order is load-bearing: the Status move snapshots the whole board, and a `ready` label on a row with no Status would make the floor refuse every `--ready` filing on its own snapshot.
 * `--board=` calls this too, with no session: that skips the Filed-by read-back, and `lead` replaces the "FILED as #n" every refusal opens with.
 * @param filing the row's number, URL, boarding and the other facts the record carries
 * @param filing.issueNumber the row's issue number
 * @param filing.url the row's URL
 * @param filing.boarding the label and Status the row is boarded with
 * @param filing.boarding.label the label the row is boarded with
 * @param filing.boarding.status the Status the row is boarded with
 * @param filing.session the session that filed the row, or `null`
 * @param filing.laneLabels the lane labels to add
 * @param filing.milestone the milestone the row carries, or `null`
 * @param filing.releaseLabel the release label, or `null`
 * @param filing.kindLabel the kind label, or `null`
 * @param filing.lead the opening words of a refusal
 * @param filing.tracker the tracker the row lives in, the home one by default
 * @param steps the `gh` calls and writes this boarding makes
 * @param steps.run the `gh` call, the real one unless a test hands it another
 * @param steps.fetchBoardStatus the reader of the row's board Status
 * @param steps.fetchLabels the reader of the row's labels
 * @param steps.moveStatus the Status move, as `moveTrackerStatus` says it
 * @param steps.ensureLabels the label ensurement
 * @returns whether every record is confirmed, or the refusal naming what is missing
 */
export function boardAndVerify(filing: BoardingFiling, steps: BoardingSteps): { ok: true; } | { ok: false; message: string; } {
  const row = boardedRow(filing, steps.run);
  const message = addToBoardOrExplain(row) ?? setStatusOrExplain(row, steps) ?? addLabelsOrExplain(row, steps) ?? confirmByReadBack(row, steps);
  return message === null ? { ok: true } : { ok: false, message };
}

/**
 * The row being boarded. `allLabels` is derived before the first step that can fail, so every refusal can name the labels it skipped.
 */
type BoardedRow = Required<BoardingFiling> & { allLabels: string[]; asked: ReturnType<ReturnType<typeof rows>["argumentsRunOf"]> };

function boardedRow({ issueNumber, url, boarding, session, laneLabels, milestone, releaseLabel = null, kindLabel = null, lead = `FILED as #${issueNumber}`, tracker = homeTracker() }: BoardingFiling, run: typeof defaultRun): BoardedRow {
  const code = rows();
  return {
    issueNumber, url, boarding, session, laneLabels, milestone, releaseLabel, kindLabel, lead, tracker,
    allLabels: [boarding.label, ...laneLabels],
    asked: code.argumentsRunOf(run),
  };
}

function addToBoardOrExplain(row: BoardedRow): string | null {
  const { url, boarding, tracker, allLabels, lead, asked } = row;
  const added = attempt(() => rows().addRowToProject({ owner: tracker.board.owner, projectNumber: tracker.board.number, url, run: asked }));
  if (added.ok) return null;
  return boardAddRefusal({ url, boarding, tracker, allLabels, repairLabels: repairLabelsCommand(row), lead }, added.error);
}

function repairLabelsCommand({ issueNumber, tracker, allLabels }: BoardedRow): string {
  return `gh issue edit ${issueNumber} --repo ${tracker.repo} `
    + `${allLabels.map((label) => `--add-label ${label}`).join(" ")}`;
}

function setStatusOrExplain(row: BoardedRow, { run, moveStatus }: BoardingSteps): string | null {
  const { issueNumber, boarding, tracker } = row;
  const statusResult = moveStatus(issueNumber, boarding.status, { run, tracker });
  return statusResult.moved ? null : unmovedStatusRefusal(row, statusResult.reason);
}

/**
 * #1249: NAME EVERY STEP A FAILED STATUS MOVE SKIPS, not only the one that failed. `row` is the row being boarded, `reason` the move's own.
 *
 * #1248 was filed with NO LABELS AT ALL and this message said only that the Status had not moved.
 * The label step is after it and never runs, so an operator who follows the refusal exactly fixes the
 * Status and stops -- and the row stays invisible to every label-keyed view, which is #623's defect
 * arriving through a partial filing rather than through a missing label.
 *
 * THE ORDER IS KEPT AND THE MESSAGE CARRIES THE WEIGHT. Applying labels first would leave a labelled
 * row on a Status failure, which is friendlier -- but it makes the Status the partial half instead,
 * and the board is what the org reads for what is claimable. A report that describes ALL of what is
 * missing is what must survive, whichever half is written first.
 */
function unmovedStatusRefusal(row: BoardedRow, reason: string | undefined): string {
  const { lead, tracker, boarding, allLabels } = row;
  return `${lead} and added to Project ${tracker.board.number}, but `
    + `its Status could not be set to "${boarding.status}" -- ${reason}\n  `
    + `AND ${quotedLabels(allLabels)} were NOT applied, because the Status failed `
    + `first and the label step never ran. Fixing only the Status leaves this row unlabelled and `
    + `invisible to every label-keyed view. Apply both: ${repairLabelsCommand(row)}`;
}

function quotedLabels(labels: string[]): string {
  return labels.map((label) => `\`${label}\``).join("/");
}

function addLabelsOrExplain(row: BoardedRow, steps: BoardingSteps): string | null {
  const added = attempt(() => addBoardLabels(row, steps));
  if (added.ok) return null;
  return `${row.lead}, boarded with Status "${row.boarding.status}", `
    + `but ${quotedLabels(row.allLabels)} could not be added -- `
    + `${(added.error as Error).message}`;
}

/**
 * Creates the labels first, because `gh issue edit --add-label` refuses a label the repository lacks, and a lane label is made for each derivation. `ensureLabels` is `row-claim.ts`'s own `ensureLabelsExist`, reused rather than copied.
 * @param row the row being boarded
 * @param row.issueNumber the row's issue number
 * @param row.tracker the tracker the row lives in
 * @param row.allLabels the labels to add
 * @param row.asked the `gh` call the row's reads make
 * @param steps the `gh` calls and writes this boarding makes
 * @param steps.run the `gh` call, the real one unless a test hands it another
 * @param steps.ensureLabels the label ensurement
 */
function addBoardLabels({ issueNumber, tracker, allLabels, asked }: BoardedRow, { run, ensureLabels }: BoardingSteps): void {
  ensureLabels(allLabels, { run, repo: tracker.repo });
  rows().addLabelsToRowIn({ repo: tracker.repo, number: issueNumber, labels: allLabels, run: asked });
}

function confirmByReadBack(row: BoardedRow, steps: BoardingSteps): string | null {
  const { session, boarding, laneLabels, milestone, releaseLabel, kindLabel, tracker, lead } = row;
  const missing = unverifiedFilingFields(readBackOf(row, steps),
    { session, label: boarding.label, status: boarding.status, laneLabels, milestone, releaseLabel, kindLabel,
      projectNumber: tracker.board.number });
  if (missing.length === 0) return null;
  return `${lead}, but the read-back does not confirm it -- `
    + `missing: ${missing.join(", ")}. Refusing to report success for a row it could not fully board.`;
}

/**
 * Reads back what the filing must confirm. A read that fails is passed on as `null`, which `unverifiedFilingFields` names as not confirmed, rather than crashing the filing.
 * @param row the row being read back
 * @param row.issueNumber the row's issue number
 * @param row.tracker the tracker the row lives in
 * @param row.asked the `gh` call the row's reads make
 * @param steps the `gh` calls and reads this boarding makes
 * @param steps.run the `gh` call
 * @param steps.fetchBoardStatus the reader of the row's board Status
 * @param steps.fetchLabels the reader of the row's labels
 */
function readBackOf({ issueNumber, tracker, asked }: BoardedRow, { run, fetchBoardStatus, fetchLabels }: BoardingSteps) {
  const { repo } = tracker;
  const body = attempt(() => rows().bodyTextOfRowIn({ repo, number: issueNumber, run: asked }));
  const milestone = attempt(() => rows().milestoneTitleOfRow({ repo, number: issueNumber, run: asked }).trim() || null);
  return {
    labels: fetchLabels(issueNumber, { repo }).labels,
    body: body.ok ? body.value : null,
    boardStatus: fetchBoardStatus(issueNumber, { run, tracker }),
    milestone: milestone.ok ? milestone.value : null,
  };
}

type BoardAddFacts = {
  url: string; boarding: { status: string; label: string; }; tracker: Tracker;
  allLabels: string[]; repairLabels: string; lead: string;
};

/**
 * The item-add rung's refusal: what failed, what it skipped, and the command for each. It is kept out of `boardAndVerify` for that function's line budget.
 * This rung skips two steps rather than one, so it is the only refusal in the ladder that has to describe a repair in three parts.
 * @param facts the board add's facts
 * @param facts.url the row's URL
 * @param facts.boarding the Status and label the row is boarded with
 * @param facts.boarding.status the Status the row is boarded with
 * @param facts.boarding.label the label the row is boarded with
 * @param facts.tracker the tracker the row lives in
 * @param facts.allLabels the labels the repair must apply
 * @param facts.repairLabels the command that applies them
 * @param facts.lead the opening words of the refusal
 * @param error the error the board add threw
 * @returns the refusal message
 */
function boardAddRefusal(facts: BoardAddFacts, error: unknown): string {
  const { url, boarding, tracker, allLabels, repairLabels, lead } = facts;
  return `${lead}, but could NOT add it to Project ${tracker.board.number} -- refusing to `
    + `report success for a row nothing else can find. ${(error as Error).message}\n  `
    + `AND neither the Status "${boarding.status}" nor ${quotedLabels(allLabels)} `
    + `were applied, because both steps sit behind the board add and neither ran. Adding it by hand `
    + `alone leaves this row on the board with no Status and no labels. Apply all three:\n`
    + `    gh project item-add ${tracker.board.number} --owner ${tracker.board.owner} --url ${url}\n`
    + `    gh project item-edit ${tracker.board.number} --owner ${tracker.board.owner} --url ${url} `
    + `--field Status --value "${boarding.status}"\n`
    + `    ${repairLabels}`;
}
