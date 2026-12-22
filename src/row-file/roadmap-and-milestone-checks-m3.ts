/**
 * Split out of `src/row-file/roadmap-and-milestone-checks.ts` so every part stays within 500 lines (max-lines burndown, module 34 declarations).,Moved: BOARD_FLAG, BoardedRow, BoardingSteps, FILE_ROW_CALL_MS, RoadmapAsk, SpecReviewWrites, addBoardLabels, addLabelsOrExplain, addToBoardOrExplain, boardAddRefusal, boardAndVerify, boardArgvRefusal, boardExisting, confirmByReadBack, differingValueWarning, isOnBoardOf, missingFieldRefusal, promoteAndReviewRow, providerAsk, quotedLabels, readBackOf, releaseArgvFor, repairLabelsCommand, reportUnfinished, reportUnreadNumber, reviewAndRaise, reviewPromotedSpec, reviewWithoutThrowing, setStatusOrExplain, spawnGhIssueCreate, unmovedStatusRefusal, unnamedOptionRefusal, unreadEpicRefusal, unreadFieldRefusal. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { fetchLabels as fetchIssueLabels } from "../row-claim.ts";
import { PROJECT_NUMBER } from "../board-snapshot.ts";
import { rows } from "../plugins/rows.ts";
import { REPO } from "../project-identity.ts";
import { loadLanes } from "../lane-ownership.ts";
import { decide, type DecisionDeps } from "../decision-provider.ts";
import { attempt } from "../lib/attempt.ts";
import { SPEC_REVIEW_LABEL, reviewSpec, specBlocksOf, type ReviewVerdict } from "../spec-lint.ts";
import { READY_LABEL } from "../claim-labels.ts";
import {
  BACKLOG_STATUS, EPIC_LABEL, READY_STATUS, fetchIssueBoardStatus, homeTracker, outOfReleaseArgv,
  type RoadmapField, type RoadmapItem, type RoadmapPlan, unverifiedFilingFields,
} from "./title-kind-and-label-refusals.ts";
import {
  ROADMAP_FIELD, ROADMAP_FLAG, defaultRun, type Tracker,
} from "./issue-body-and-region-checks.ts";
import {
  boardFromArgv, boardLane, ensureLabelsOn, openUnclaimedGate, promoteFromArgv, readSpecLintFlag,
  usesMilestones,
} from "./roadmap-and-milestone-checks-m1.ts";
import type { SpecReviewDeps } from "./roadmap-and-milestone-checks-m1.ts";
import {
  PROMOTE_FLAG, claimableBodyRefusal, hostDecisionDeps, moveTrackerStatus, promoteRow,
  raiseSpecReview, rowBodyOf,
} from "./roadmap-and-milestone-checks-m2.ts";

/** The longest the filing waits for the `gh issue create`: it had no bound before it moved, and the code host's own 30 s cut would report "nothing was filed" for a create GitHub then applied, so the row would be filed twice. */
const FILE_ROW_CALL_MS = 600_000;

/** @param argv @param {Tracker} tracker @param {{ tracker: Tracker[] }} declaration @returns {string[]} */
export const releaseArgvFor = (argv: string[], tracker: Tracker, declaration: { tracker: Tracker[]; }): string[] => (usesMilestones(tracker, declaration) ? outOfReleaseArgv(argv) : argv);

/**
 * Every argument, unchanged, straight to the real `gh issue create`. Captures stdout (the created issue's
 * URL) instead of inheriting the terminal -- #844: this file now reports its OWN verdict after boarding
 * and reading it back, not `gh`'s raw output, and needs the URL to do either.
 * @returns gh's own stdout, trimmed
 */
export function spawnGhIssueCreate(argv: string[]): string {
  const code = rows();
  return code.fileRowFromArguments({ argv, run: code.ownRunWithin(FILE_ROW_CALL_MS) });
}

export type RoadmapAsk = { ref: { repo: string; number: number }; tracker: Tracker; given: string | null; epicValue: string | null };

export function unreadEpicRefusal(ref: RoadmapAsk["ref"], error: unknown): RoadmapPlan {
  return { refusal: `row-file: REFUSING to file -- could not read the Roadmap value of ${ref.repo}#${ref.number}, so whether this row owes one is unknown: ${(error as Error).message}. Nothing was filed.` };
}

export function unreadFieldRefusal(tracker: Tracker, error: unknown): RoadmapPlan {
  return { refusal: `row-file: REFUSING to file -- could not read the \`${ROADMAP_FIELD}\` field of ${tracker.board.owner}/projects/${tracker.board.number}: ${(error as Error).message}. Nothing was filed.` };
}

export function missingFieldRefusal({ ref, tracker, epicValue }: RoadmapAsk): RoadmapPlan {
  return { refusal: `row-file: REFUSING to file -- ${tracker.board.owner}/projects/${tracker.board.number} has no \`${ROADMAP_FIELD}\` field, so a row filed under ${ref.repo}#${ref.number} (${epicValue === null ? "no value" : `\`${epicValue}\``}) cannot be given one. Nothing was filed.` };
}

export function unnamedOptionRefusal({ ref, given, epicValue }: RoadmapAsk, field: RoadmapField): RoadmapPlan {
  const names = field.options.map((option) => `\`${option.name}\``).join(", ");
  const said = given === null ? `its epic ${ref.repo}#${ref.number} carries \`${ROADMAP_FIELD}\` = \`${epicValue}\`, and \`${ROADMAP_FLAG}<option>\` is absent`
    : `\`${ROADMAP_FLAG}${given}\` names no option of the project`;
  return { refusal: `row-file: REFUSING to file -- ${said}. Every row filed under a roadmap epic is given its value (a11ign#928); name one of: ${names}. Nothing was filed.` };
}

export function differingValueWarning({ ref, epicValue }: RoadmapAsk, optionName: string): string | null {
  return epicValue !== null && epicValue !== optionName
    ? `row-file: WARNING -- \`${ROADMAP_FLAG}${optionName}\` differs from ${ref.repo}#${ref.number}'s \`${ROADMAP_FIELD}\` (\`${epicValue}\`); the row is given the one you named.` : null;
}

export function reportUnreadNumber(url: string): number {
  return reportUnfinished(`row-file: FILED, but could not read an issue number back from gh's own output `
    + `-- cannot board it or verify it. gh printed: ${url}\n`);
}

export function reportUnfinished(problem: string): number {
  process.stderr.write(problem);
  return 2;
}

export function isOnBoardOf(item: RoadmapItem, { board }: Tracker): boolean {
  return item.number === board.number && item.owner.toLowerCase() === board.owner.toLowerCase();
}

type BoardedRow = Required<Parameters<typeof boardAndVerify>[0]> & { allLabels: string[]; asked: ReturnType<ReturnType<typeof rows>["argumentsRunOf"]> };

type BoardingSteps = Parameters<typeof boardAndVerify>[1];

/**
 * THE PROMOTE ACT, THEN JEV'S READING OF WHAT IT PROMOTED: the one call `main` makes for `--promote=`. The exit code is `promoteRow`'s, whatever Jev says: the warning
 * is printed and never changes it, and a promotion that refused (non-zero) is not read at all. The reading shares the act's `run`, `fetchLabels`, `ensureLabels` and
 * `specLint.enabled` unless `review` overrides them, so a caller's fakes reach both.
 */
export async function promoteAndReviewRow(argv: string[], deps: Parameters<typeof promoteRow>[1] & { review?: SpecReviewDeps; } = {}): Promise<number> {
  const { review, ...promote } = deps;
  const code = promoteRow(argv, promote);
  const promoted = code === 0 ? promoteFromArgv(argv) : null;
  if (promoted === null) return code;
  const verdict = await reviewPromotedSpec(promoted, { enabled: promote.specLint?.enabled, run: promote.run, fetchLabels: promote.fetchLabels, ensureLabels: promote.ensureLabels, ...review });
  if (verdict?.warn) process.stderr.write(`row-file: warning -- #${promoted} is Ready and now carries \`${SPEC_REVIEW_LABEL}\`: ${verdict.reason}\n`);
  return code;
}

/**
 * Jev's reading of #`issueNumber`'s `spec` block, after its promotion. `null` is nothing asked: the flag off, or a row with no block. NEVER THROWS and never
 * changes the promotion: a write that fails is said on stderr and the row stays Ready.
 */
export async function reviewPromotedSpec(issueNumber: number, deps: SpecReviewDeps = {}): Promise<ReviewVerdict | null> {
  const { enabled = readSpecLintFlag(), run = defaultRun, fetchLabels = fetchIssueLabels, ensureLabels = ensureLabelsOn } = deps;
  if (!enabled) return null;
  return reviewWithoutThrowing(issueNumber, { run, fetchLabels, ensureLabels }, deps);
}

type SpecReviewWrites = Required<Pick<SpecReviewDeps, "run" | "fetchLabels" | "ensureLabels">>;

async function reviewWithoutThrowing(issueNumber: number, writes: SpecReviewWrites, asking: Pick<SpecReviewDeps, "ask" | "decision">): Promise<ReviewVerdict | null> {
  try {
    return await reviewAndRaise(issueNumber, writes, asking);
  } catch (error) {
    process.stderr.write(`row-file: #${issueNumber} is promoted, and Jev's reading of its spec could not be acted on (${String((error as Error)?.message ?? error).split("\n")[0]}); no warning was raised.\n`);
    return null;
  }
}

async function reviewAndRaise(issueNumber: number, writes: SpecReviewWrites, { ask, decision }: Pick<SpecReviewDeps, "ask" | "decision">): Promise<ReviewVerdict | null> {
  const [specText] = specBlocksOf(rowBodyOf(issueNumber, writes.run));
  if (specText === undefined) return null; // no block, nothing to read: a decomposition row
  const verdict = await reviewSpec(specText, ask ?? providerAsk(issueNumber, decision));
  if (verdict.warn) raiseSpecReview(issueNumber, verdict, writes);
  return verdict;
}

/** `decide`, bound as `reviewSpec`'s `ask`. A host with no declaration throws here, which `reviewSpec` reads as no reading. */
function providerAsk(issueNumber: number, given?: DecisionDeps): Parameters<typeof reviewSpec>[1] {
  return async (question, specText) => {
    const deps = given ?? hostDecisionDeps();
    const decision = await decide("spec-review", { spec: specText }, { spec: question }, { id: `${REPO}#${issueNumber}`, ...deps });
    const answer = decision.answers.spec;
    return answer === undefined ? null : { value: answer.value, fellBack: answer.fellBack };
  };
}

/** #3330: the flag that makes this invocation a BOARD of an existing row. */
export const BOARD_FLAG = "--board=";

/**
 * #3330: every argument but `--board=`, `--lane=` and `--session=` refused, for `promoteArgvRefusal`'s
 * reason: boarding files nothing, and a `--title` or `--label` silently ignored on the path you are on is
 * the defect `refuseUnknownFlags` exists to end.
 * @returns
 */
export function boardArgvRefusal(argv: string[]): string | null {
  const stray = argv.filter((a) => !["--board=", "--lane=", "--session="].some((f) => a.startsWith(f)));
  if (stray.length === 0) return null;
  return `row-file: REFUSING to board -- \`${BOARD_FLAG}<n>\` takes no argument but \`--lane=<owner>\` and `
    + `\`--session=<name>\`, and ${stray.length} other(s) were given: ${stray.join(", ")}. Boarding FILES `
    + "NOTHING: it adds an existing row to the Project as Ready with a lane label. Nothing was changed.";
}

/**
 * #3330: board an existing OPEN row as Ready, or leave it alone. The board is read FIRST, so a row already
 * on it in ANY Status (Backlog, Ready, In progress) costs one request and no write -- the sweep calls this
 * for every open `regression` row on every fire. An unreadable board REFUSES: absent and unreadable are
 * different states, and boarding on a guess could move a row that was already in flight.
 * Then `promoteGate`'s claimability rules (an `epic` skips the body half, #4456, and boards Backlog), then `boardAndVerify` (additive labels, never the full-set PUT:
 * this row is not being promoted from `backlog` and keeps `regression`, `out-of-release` and the rest).
 * @returns
 */
export function boardExisting(argv: string[], deps: {
        run: typeof defaultRun; fetchBoardStatus: typeof fetchIssueBoardStatus;
        fetchLabels: typeof fetchIssueLabels; moveStatus: typeof moveTrackerStatus;
        ensureLabels: typeof ensureLabelsOn; loadLanesConfig: typeof loadLanes;
    }): { ok: true; message: string; } | { ok: false; code: number; message: string; } {
  const issueNumber = boardFromArgv(argv);
  if (issueNumber === null) {
    return { ok: false, code: 1, message: `row-file: \`${BOARD_FLAG}<n>\` needs a row number -- `
      + `\`${BOARD_FLAG}3329\`. Nothing was changed.` };
  }
  const lane = boardLane(argv, deps.loadLanesConfig);
  if ("refusal" in lane) return { ok: false, code: 1, message: lane.refusal };
  const status = attempt(() => deps.fetchBoardStatus(issueNumber, { run: deps.run }));
  if (!status.ok) {
    return { ok: false, code: 1, message: `row-file: REFUSING to board #${issueNumber} -- whether it is already `
      + `on Project ${PROJECT_NUMBER} could not be read, and boarding a row that may be in flight on a guess `
      + `could move it. ${(status.error as Error).message} Nothing was changed.` };
  }
  if (status.value !== null) {
    return { ok: true, message: `#${issueNumber} is already boarded on Project ${PROJECT_NUMBER} `
      + `(Status "${status.value}"): left alone, nothing written.` };
  }
  const state = openUnclaimedGate(issueNumber, deps);
  const isEpic = state.labels.includes(EPIC_LABEL);
  const gate = state.refusal ?? (isEpic ? null : claimableBodyRefusal(issueNumber, deps.run));
  if (gate !== null) {
    return { ok: false, code: 1, message: `row-file: \`${BOARD_FLAG}${issueNumber}\` is refused by the same `
      + `claimability rules as \`${PROMOTE_FLAG}\`:\n${gate}` };
  }
  // An epic's state label is `epic`, already on it (#3942: `epic` REPLACES `backlog`); Backlog is its Status, not a label to add.
  const boarding = isEpic ? { label: EPIC_LABEL, status: BACKLOG_STATUS } : { label: READY_LABEL, status: READY_STATUS };
  const result = boardAndVerify({ issueNumber, url: `https://github.com/${REPO}/issues/${issueNumber}`,
    boarding, session: null, laneLabels: [lane.label],
    milestone: null, lead: `Row #${issueNumber} (filed by somebody else)` }, deps);
  if (!result.ok) return { ok: false, code: 2, message: `row-file: ${result.message}` };
  return { ok: true, message: `#${issueNumber} boarded: Project ${PROJECT_NUMBER} item, Status `
    + `"${boarding.status}", \`${boarding.label}\` + \`${lane.label}\` added beside its other labels.` };
}

/**
 * #844: board the freshly-created issue, set its Status, ONLY THEN add the board label, and finally
 * read all three records back -- pulled out of `createIssue` to keep that function's own complexity
 * under this repo's gate; it is the same one concept (board it, then prove it) written out, rather than
 * a genuinely separate responsibility.
 *
 * THE LABEL GOES ON LAST, AND THAT ORDER IS LOAD-BEARING, FOUND BY DOGFOODING THIS EXACT FIX (#867,
 * filed live with `--ready` while building this row): `moveStatus` snapshots the WHOLE board first
 * (#399's own rule), and #747's own floor inside that snapshot refuses if any OPEN `ready`-labelled
 * issue has no Status. A `ready` label added at CREATION time -- before the item is even on the board,
 * let alone has a Status -- makes the freshly-filed row itself the exact row that floor exists to catch,
 * refusing every `--ready` filing, always, on its own snapshot. Labelling AFTER the Status is set means
 * no reader (including this filing's own next step) ever sees `ready` without a Status: the row is
 * either not yet labelled `ready` at all (invisible to that floor, same as an ordinary unlabelled issue)
 * or fully consistent (labelled AND Statused) by the time anything could ask.
 * `--board=` (a row somebody else filed) calls this too: `session: null` skips the Filed-by read-back and
 * `lead` replaces the "FILED as #n" every refusal opens with, which would be false of a row that already existed.
 * #4078: `tracker` is the tracker the row lives in -- its repository for every label and read, its board for the item-add, the Status move and
 * the read-back, which asks the SAME board it wrote. The home tracker by default, which is what `--board=` and `--promote=` mean.
 * @returns
 */
export function boardAndVerify({ issueNumber, url, boarding, session, laneLabels, milestone,
  releaseLabel = null, kindLabel = null, lead = `FILED as #${issueNumber}`, tracker = homeTracker() }: {
        issueNumber: number; url: string; boarding: { label: string; status: string; };
        session: string | null; laneLabels: string[]; milestone: string | null;
        releaseLabel?: string | null; kindLabel?: string | null; lead?: string; tracker?: Tracker;
    },
{ run, fetchBoardStatus, fetchLabels, moveStatus, ensureLabels }: {
    run: typeof defaultRun; fetchBoardStatus: typeof fetchIssueBoardStatus;
    fetchLabels: typeof fetchIssueLabels; moveStatus: typeof moveTrackerStatus;
    ensureLabels: typeof ensureLabelsOn;
}): { ok: true; } | { ok: false; message: string; } {
  const code = rows();
  const row: BoardedRow = {
    issueNumber, url, boarding, session, laneLabels, milestone, releaseLabel, kindLabel, lead, tracker,
    // #1249: derived above the first step that can fail, so every refusal can name the labels it skipped.
    allLabels: [boarding.label, ...laneLabels],
    asked: code.argumentsRunOf(run),
  };
  const steps = { run, fetchBoardStatus, fetchLabels, moveStatus, ensureLabels };
  const message = addToBoardOrExplain(row) ?? setStatusOrExplain(row, steps) ?? addLabelsOrExplain(row, steps) ?? confirmByReadBack(row, steps);
  return message === null ? { ok: true } : { ok: false, message };
}

function addToBoardOrExplain(row: BoardedRow): string | null {
  const { url, boarding, tracker, allLabels, lead, asked } = row;
  const added = attempt(() => rows().addRowToProject({ owner: tracker.board.owner, projectNumber: tracker.board.number, url, run: asked }));
  if (added.ok) return null;
  // #1249, SECOND RUNG: this one skips TWO steps, not one. item-add is the first of three, and the
  // Status and the labels below both sit behind it -- so an operator who follows this message exactly
  // gets the row onto the board with no Status and no labels, which is the partial filing this whole
  // ladder exists to refuse, one rung up. Reported by worker-capture on #1250, whose point was that
  // the first fix reached the rung MY filing hit and not the rung THEIRS did.
  return boardAddRefusal({ url, boarding, tracker, allLabels, repairLabels: repairLabelsCommand(row), lead }, added.error);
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

function repairLabelsCommand({ issueNumber, tracker, allLabels }: BoardedRow): string {
  return `gh issue edit ${issueNumber} --repo ${tracker.repo} `
    + `${allLabels.map((label) => `--add-label ${label}`).join(" ")}`;
}

function addLabelsOrExplain(row: BoardedRow, steps: BoardingSteps): string | null {
  const added = attempt(() => addBoardLabels(row, steps));
  if (added.ok) return null;
  return `${row.lead}, boarded with Status "${row.boarding.status}", `
    + `but ${quotedLabels(row.allLabels)} could not be added -- `
    + `${(added.error as Error).message}`;
}

function addBoardLabels({ issueNumber, tracker, allLabels, asked }: BoardedRow, { run, ensureLabels }: BoardingSteps): void {
  // #883: `lane:<owner>` is a PER-DERIVATION label -- `lane:dispatcher`, `lane:any`, whatever the
  // Region maps to -- and #749's own lesson applies identically here: `gh issue edit --add-label`
  // refuses a label that does not already exist in the repository. `ensureLabels` (row-claim.ts's own
  // `ensureLabelsExist`, reused rather than a second copy) creates it idempotently first.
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

function readBackOf({ issueNumber, tracker, asked }: BoardedRow, { run, fetchBoardStatus, fetchLabels }: BoardingSteps) {
  const { repo } = tracker;
  const body = attempt(() => rows().bodyTextOfRowIn({ repo, number: issueNumber, run: asked }));
  const milestone = attempt(() => rows().milestoneTitleOfRow({ repo, number: issueNumber, run: asked }).trim() || null);
  return {
    labels: fetchLabels(issueNumber, { repo }).labels,
    body: body.ok ? body.value : null, // read-back failure reads as "cannot confirm the Filed-by line", not a crash
    boardStatus: fetchBoardStatus(issueNumber, { run, tracker }),
    milestone: milestone.ok ? milestone.value : null, // unreadable reads as "cannot confirm", which `unverifiedFilingFields` names
  };
}

/**
 * The item-add rung's refusal: what failed, what it SKIPPED, and the command for each.
 *
 * Extracted for `boardAndVerify`'s line budget, but it earns its own name: this is the rung that skips
 * TWO steps rather than one, so it is the only refusal in the ladder that has to describe a repair in
 * three parts. Reported by worker-capture on #1250 -- the first #1249 fix reached the Status rung, which
 * is the one the FILING author hit, and left this one, which is the rung the reviewer's own filing hit.
 */
function boardAddRefusal({ url, boarding, tracker, allLabels, repairLabels, lead }: {
        url: string; boarding: { status: string; label: string; }; tracker: Tracker;
        allLabels: string[]; repairLabels: string; lead: string;
    }, error: unknown) {
  const { number: boardNumber, owner: boardOwner } = tracker.board;
  return `${lead}, but could NOT add it to Project ${boardNumber} -- refusing to `
    + `report success for a row nothing else can find. ${(error as Error).message}\n  `
    + `AND neither the Status "${boarding.status}" nor ${quotedLabels(allLabels)} `
    + `were applied, because both steps sit behind the board add and neither ran. Adding it by hand `
    + `alone leaves this row on the board with no Status and no labels. Apply all three:\n`
    + `    gh project item-add ${boardNumber} --owner ${boardOwner} --url ${url}\n`
    + `    gh project item-edit ${boardNumber} --owner ${boardOwner} --url ${url} `
    + `--field Status --value "${boarding.status}"\n`
    + `    ${repairLabels}`;
}

function quotedLabels(labels: string[]): string {
  return labels.map((label) => `\`${label}\``).join("/");
}
