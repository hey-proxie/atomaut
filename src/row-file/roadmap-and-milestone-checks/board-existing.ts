/**
 * Boards an existing open row that is on no board: the same claimability rules as promotion, then the board add, Status and lane label, read back.
 */
import { attempt } from "../../lib/attempt.ts";
import { flagValue } from "../../lib/cli-flags.ts";
import { loadLanes } from "../../ownership/lane-ownership.ts";
import { PROJECT_NUMBER } from "../../board/board-snapshot.ts";
import { fetchLabels as fetchIssueLabels } from "../../row-claim.ts";
import { REPO } from "../../project/project-identity.ts";
import { READY_LABEL } from "../../claims/claim-labels.ts";
import { LANE_PREFIX, LANES_FILE_PATH } from "../../project/project-vocabulary.ts";
import { defaultRun } from "../issue-body-and-region-checks.ts";
import { BACKLOG_STATUS, EPIC_LABEL, READY_STATUS, fetchIssueBoardStatus } from "../title-kind-and-label-refusals.ts";
import { ensureLabelsOn, moveTrackerStatus } from "./board-writes.ts";
import { boardAndVerify } from "./board-and-verify.ts";
import { claimableBodyRefusal, openUnclaimedGate } from "./promotion-gate.ts";
import { type ActOutcome, PROMOTE_FLAG } from "./promotion-write.ts";

/** #3330: the flag that makes this invocation a BOARD of an existing row. */
export const BOARD_FLAG = "--board=";

/**
 * Every argument but `--board=`, `--lane=` and `--session=` is refused. Boarding files nothing, and a `--title` or `--label` silently ignored on this path is the defect `refuseUnknownFlags` exists to end.
 * @param argv the command's arguments
 * @returns the refusal, or `null` when only the allowed arguments are given
 */
export function boardArgvRefusal(argv: string[]): string | null {
  const stray = argv.filter((a) => !["--board=", "--lane=", "--session="].some((f) => a.startsWith(f)));
  if (stray.length === 0) return null;
  return `row-file: REFUSING to board -- \`${BOARD_FLAG}<n>\` takes no argument but \`--lane=<owner>\` and `
    + `\`--session=<name>\`, and ${stray.length} other(s) were given: ${stray.join(", ")}. Boarding FILES `
    + "NOTHING: it adds an existing row to the Project as Ready with a lane label. Nothing was changed.";
}

type BoardExistingSeams = {
  run: typeof defaultRun; fetchBoardStatus: typeof fetchIssueBoardStatus;
  fetchLabels: typeof fetchIssueLabels; moveStatus: typeof moveTrackerStatus;
  ensureLabels: typeof ensureLabelsOn; loadLanesConfig: typeof loadLanes;
};

/**
 * Boards an existing open row that is on no board, which filing cannot do: filing boards only the row it creates, and `--promote` only moves a Status, which `gh` refuses for an issue never added to the Project.
 * The board is read first, so a row already on it in any Status costs one request and no write. An unreadable board refuses, because absent and unreadable are different states, and boarding on a guess could move a row that was already in flight.
 * Then the claimability rules of `promoteGate` apply, except that an epic skips the body half and boards as Backlog, its Status. An epic's `epic` label is its state label and is already on it, so no label is added for it.
 * `boardAndVerify` adds labels additively, never as the full-set write, because this row keeps the labels it already has.
 * @param argv the command's arguments
 * @param deps the seams of the board, the lanes and the writes
 * @param deps.run the `gh` call
 * @param deps.fetchBoardStatus the reader of the row's board Status
 * @param deps.fetchLabels the reader of the row's labels
 * @param deps.moveStatus the Status move
 * @param deps.ensureLabels the label ensurement
 * @param deps.loadLanesConfig the reader of the lanes file
 * @returns the outcome and its message
 */
export function boardExisting(argv: string[], deps: BoardExistingSeams): ActOutcome {
  const issueNumber = boardFromArgv(argv);
  if (issueNumber === null) return missingRowNumber();
  const lane = boardLane(argv, deps.loadLanesConfig);
  if ("refusal" in lane) return refusedBoard(lane.refusal);
  const status = attempt(() => deps.fetchBoardStatus(issueNumber, { run: deps.run }));
  if (!status.ok) return refusedBoard(unreadBoardMessage(issueNumber, status.error));
  if (status.value !== null) return { ok: true, message: alreadyBoardedMessage(issueNumber, status.value) };
  return boardUnboarded(issueNumber, lane.label, deps);
}

function refusedBoard(message: string): ActOutcome {
  return { ok: false, code: 1, message };
}

function missingRowNumber(): ActOutcome {
  return refusedBoard(`row-file: \`${BOARD_FLAG}<n>\` needs a row number -- `
    + `\`${BOARD_FLAG}3329\`. Nothing was changed.`);
}

function unreadBoardMessage(issueNumber: number, error: unknown): string {
  return `row-file: REFUSING to board #${issueNumber} -- whether it is already `
    + `on Project ${PROJECT_NUMBER} could not be read, and boarding a row that may be in flight on a guess `
    + `could move it. ${(error as Error).message} Nothing was changed.`;
}

function alreadyBoardedMessage(issueNumber: number, status: string): string {
  return `#${issueNumber} is already boarded on Project ${PROJECT_NUMBER} `
    + `(Status "${status}"): left alone, nothing written.`;
}

function boardUnboarded(issueNumber: number, laneLabel: string, deps: BoardExistingSeams): ActOutcome {
  const state = openUnclaimedGate(issueNumber, deps);
  const isEpic = state.labels.includes(EPIC_LABEL);
  const gate = state.refusal ?? (isEpic ? null : claimableBodyRefusal(issueNumber, deps.run));
  if (gate !== null) return refusedBoard(`row-file: \`${BOARD_FLAG}${issueNumber}\` is refused by the same `
    + `claimability rules as \`${PROMOTE_FLAG}\`:\n${gate}`);
  const boarding = isEpic ? { label: EPIC_LABEL, status: BACKLOG_STATUS } : { label: READY_LABEL, status: READY_STATUS };
  return boardedOutcome(issueNumber, { boarding, laneLabel }, deps);
}

function boardedOutcome(issueNumber: number, { boarding, laneLabel }: { boarding: { label: string; status: string; }; laneLabel: string; }, deps: BoardExistingSeams): ActOutcome {
  const result = boardAndVerify({ issueNumber, url: `https://github.com/${REPO}/issues/${issueNumber}`,
    boarding, session: null, laneLabels: [laneLabel],
    milestone: null, lead: `Row #${issueNumber} (filed by somebody else)` }, deps);
  if (!result.ok) return { ok: false, code: 2, message: `row-file: ${result.message}` };
  return { ok: true, message: `#${issueNumber} boarded: Project ${PROJECT_NUMBER} item, Status `
    + `"${boarding.status}", \`${boarding.label}\` + \`${laneLabel}\` added beside its other labels.` };
}

/**
 * The `lane:<owner>` label `--lane=` names, or a refusal. It is checked against the lanes file (`any` is always a lane), because `ensureLabels` would otherwise mint `lane:typo` and board the row under it.
 * @param argv the command's arguments
 * @param loadLanesConfig the reader of the lanes file
 * @returns the lane label, or the refusal
 */
function boardLane(argv: string[], loadLanesConfig: typeof loadLanes): { label: string; } | { refusal: string; } {
  const owner = (flagValue(argv, "lane") ?? "").trim();
  if (owner === "") return { refusal: laneRequiredRefusal() };
  const lanes = loadLanesConfig();
  const known = lanes === null ? null : lanes.lanes.map((lane) => lane.owner);
  const laneRefused = lanes === null || (owner !== "any" && !known?.includes(owner));
  if (laneRefused) return { refusal: unknownLaneRefusal(owner, known) };
  return { label: `${LANE_PREFIX}${owner}` };
}

function laneRequiredRefusal(): string {
  return "row-file: REFUSING to board -- `--lane=<owner>` is required: a Ready row with no lane "
    + "is the state this act exists to end. Use `--lane=any` for a row no lane owns. Nothing was changed.";
}

function unknownLaneRefusal(owner: string, known: string[] | null): string {
  return known === null
    ? `row-file: could not read ${LANES_FILE_PATH} -- refusing to guess whether \`${owner}\` is a lane. `
      + "Nothing was changed."
    : `row-file: REFUSING to board -- \`${owner}\` is not a lane owner in ${LANES_FILE_PATH} `
      + `(${["any", ...(known ?? [])].join(", ")}). Nothing was changed.`;
}

/**
 * The row to board, or `null` when `--board=` is empty or not a positive integer. `main` routes on the flag's presence, so `null` can only mean the value is unusable, and must refuse, never file.
 * @param argv the command's arguments
 * @returns the row number, or `null`
 */
export function boardFromArgv(argv: string[]): number | null {
  const value = (flagValue(argv, "board") ?? "").trim();
  return /^[1-9]\d*$/.test(value) ? Number(value) : null;
}
