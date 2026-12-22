import { fetchLabels as fetchIssueLabels } from "../row-claim.ts";
import { rows } from "../plugins/rows.ts";
import { DEFECT_LABEL } from "../defect-class-line.ts";
import { homeProjectDeclaration } from "../project-config.ts";
import { rowTracker } from "../row-tracker.ts";
import { unsplitDoneWhenRefusal } from "../unsplit-done-when.ts";
import { loadLanes } from "../lane-ownership.ts";
import { sweepFilingAtFiling } from "../sweep-window.ts";
import { appendDistinctFrom } from "../duplicate-row.ts";
import { attempt } from "../lib/attempt.ts";
import {
  BOARD_LABELS, boardingFor, declaresRelease, duplicateTitleRefusal, epicRoadmapValue,
  fetchIssueBoardStatus, issueNumberFromUrl, kindLabelOf, kindRefusal, labelValuesFromArgv,
  openMilestones, parentFromArgv, parentRef, releaseExpectation, roadmapFieldOf, roadmapFromArgv,
  roadmapItemsOf, type RoadmapField, type RoadmapPlan, withKindLabel, withoutLabels,
} from "./title-kind-and-label-refusals.ts";
import {
  ROADMAP_FIELD, absentRegionTopDirReason, blockedByNumbers, blockedByRefusal, bodyFromArgv,
  defaultRun, fileRefusalReason, filingWarnings, readBlocker, sessionFromArgv, type Tracker,
  withFiledBy,
} from "./issue-body-and-region-checks.ts";
import {
  chooseTracker, ensureLabelsOn, ensureReleaseLabel, laneLabelsOrRefusal,
  primaryMilestoneRefusal, primaryMilestoneTitles, reportNothingFiled,
} from "./roadmap-and-milestone-checks-m1.ts";
import {
  blastRadiusOf, filedInTracker, moveTrackerStatus, optionNamed, roadmapWithoutParentRefusal,
  undeclaredReleaseRefusal,
} from "./roadmap-and-milestone-checks-m2.ts";
import { boardAndVerify, differingValueWarning, isOnBoardOf, missingFieldRefusal, releaseArgvFor, reportUnfinished, reportUnreadNumber, spawnGhIssueCreate, unnamedOptionRefusal, unreadEpicRefusal, unreadFieldRefusal } from "./roadmap-and-milestone-checks-m3.ts";
import type { RoadmapAsk } from "./roadmap-and-milestone-checks-m3.ts";
export { BOARD_FLAG, boardAndVerify, boardArgvRefusal, boardExisting, promoteAndReviewRow, reviewPromotedSpec } from "./roadmap-and-milestone-checks-m3.ts";
export { PROMOTE_FLAG, moveTrackerStatus, promoteArgvRefusal, promoteRefusalReason, promoteRow, recordSpecLintRefusals, roadmapWithoutParentRefusal } from "./roadmap-and-milestone-checks-m2.ts";
export { boardFromArgv, chooseTracker, ensureLabelsOn, labelSetForPromotion, primaryMilestoneRefusal, primaryMilestoneTitles, promoteFromArgv, promotionLabelsSettled, readSpecLintFlag, specLintDeps, unverifiedPromotionFields, withAcceptanceLane } from "./roadmap-and-milestone-checks-m1.ts";
export type { SpecLintAtPromotion, SpecReviewDeps } from "./roadmap-and-milestone-checks-m1.ts";

/**
 * Checks, then (only if it passes) files, with `Filed-by:` and a board label appended into the body/argv
 * that actually reach `gh`, adds the new issue to Project 2 with a matching Status, and REFUSES to
 * report success until a fresh read-back confirms all three landed -- #844: `row-file` used to hand a
 * created issue straight to `gh` with nothing else, so the filer had to remember the board and the
 * labels by hand, and five rows filed one night landed off Project 2, one (#844's own measurement) with
 * no labels at all. A row this cannot board is refused, not reported filed halfway: it prints exactly
 * which of the three did not stick and a distinct exit code, never a plain success for a row nothing
 * else can find.
 *
 * Injectable `spawnGh`/`run`/`fetchBoardStatus`/`loadLanesConfig` so a test can prove every step -- the
 * label composed into argv, the lane derivation, the board-add call, the Status move, and the read-back
 * -- without spawning a real `gh`, reaching GitHub, or reading a real `docs/lane-ownership.json`.
 * @param argv the list of string
 * @param deps
 *   `declaration` (#4078) is the project's `tracker`, `code` and `dora` lists, which `rowTracker` reads; the home project's by default
 * @param deps.spawnGh Injectable `spawnGh`/`run`/`fetchBoardStatus`/`loadLanesConfig` so a test can prove every step -- the label composed into argv, the lane derivation, the board-add call, the Status move, and the read-back -- without spawning a real `gh`, reaching GitHub, or reading a real `docs/lane-ownership.json`.
 * @param deps.run Injectable `spawnGh`/`run`/`fetchBoardStatus`/`loadLanesConfig` so a test can prove every step -- the label composed into argv, the lane derivation, the board-add call, the Status move, and the read-back -- without spawning a real `gh`, reaching GitHub, or reading a real `docs/lane-ownership.json`.
 * @param deps.fetchBoardStatus Injectable `spawnGh`/`run`/`fetchBoardStatus`/`loadLanesConfig` so a test can prove every step -- the label composed into argv, the lane derivation, the board-add call, the Status move, and the read-back -- without spawning a real `gh`, reaching GitHub, or reading a real `docs/lane-ownership.json`.
 * @param deps.fetchLabels the fetchLabels
 * @param deps.moveStatus the moveStatus
 * @param deps.ensureLabels the ensureLabels
 * @param deps.loadLanesConfig Injectable `spawnGh`/`run`/`fetchBoardStatus`/`loadLanesConfig` so a test can prove every step -- the label composed into argv, the lane derivation, the board-add call, the Status move, and the read-back -- without spawning a real `gh`, reaching GitHub, or reading a real `docs/lane-ownership.json`.
 * @param deps.declaration `declaration` (#4078) is the project's `tracker`, `code` and `dora` lists, which `rowTracker` reads
 * @param deps.roadmapItems the roadmapItems
 * @param deps.roadmapField the roadmapField
 * @returns the process exit code
 */
export function createIssue(argv: string[], deps: {
    spawnGh?: (argv: string[]) => string; run?: typeof defaultRun;
    fetchBoardStatus?: typeof fetchIssueBoardStatus; fetchLabels?: typeof fetchIssueLabels;
    moveStatus?: typeof moveTrackerStatus; ensureLabels?: typeof ensureLabelsOn;
    loadLanesConfig?: typeof loadLanes; declaration?: Parameters<typeof rowTracker>[1] & { tracker: Tracker[]; };
    roadmapItems?: typeof roadmapItemsOf; roadmapField?: typeof roadmapFieldOf; // #516
} = {}): number {
  const ctx = mergeIssueDeps(deps);
  const { declaration } = ctx;
  const session = sessionFromArgv(argv);
  const unknownKind = kindRefusal(argv);
  if (unknownKind) {
    process.stderr.write(`${unknownKind}\n`);
    return 1;
  }
  if (!session) {
    process.stderr.write("row-file: --session=<name> is required -- Filed-by: is taken from the session "
      + "filing the row, never guessed and never left blank.\n");
    return 1;
  }
  const body = bodyFromArgv(argv);
  const reason = fileRefusalReason(body) ?? roadmapWithoutParentRefusal(argv); // #516
  if (reason) {
    process.stderr.write(`${reason}\n`);
    return 1;
  }
  // #4078: THE TRACKER, chosen before anything reads a repository: the blocker below lives in it, and so do the milestone read, the
  // labels and the board.
  const chosen = chooseTracker(argv, (body as string), declaration);
  if ("refusal" in chosen) {
    process.stderr.write(`${chosen.refusal}\n`);
    return 1;
  }
  // #855: a `--ready` row names only directories its repository has. Backlog rows are not read: a judgement that can wait for pickup.
  if (boardingFor(argv).status === "Ready") {
    const absent = absentRegionTopDirReason(body as string, { code: declaration.code, trackerRepo: chosen.tracker.repo });
    if (absent) {
      process.stderr.write(`${absent}\n`);
      return 1;
    }
  }
  const { tracker } = chosen;
  if (chosen.note !== null) process.stderr.write(`${chosen.note}\n`);
  const planned = planIssue(argv, ctx, { body: body as string, session, tracker });
  if (typeof planned === "number") return planned;
  return fileIssue(planned, ctx);
}

/** The seams `createIssue` takes, each defaulted to its real one: a test replaces any of them, and nothing else reads them. */
function mergeIssueDeps(deps: NonNullable<Parameters<typeof createIssue>[1]>) {
  // A single spread merge, not seven per-property default values -- each `x = defaultX` in a destructured
  // parameter is its own branch for this repo's complexity gate, and `createIssue` already carries the
  // real decision points (session/template/lane refusals, the `gh` try/catch, the two post-file checks).
  // Injectable so a test can prove every step -- the label composed into argv, the lane derivation, the
  // board-add call, the Status move, and the read-back -- without spawning a real `gh`, reaching GitHub,
  // or reading a real `docs/lane-ownership.json`.
  return {
    spawnGh: spawnGhIssueCreate, run: defaultRun, fetchBoardStatus: fetchIssueBoardStatus,
    fetchLabels: fetchIssueLabels, moveStatus: moveTrackerStatus, ensureLabels: ensureLabelsOn,
    loadLanesConfig: loadLanes, milestones: openMilestones, primaryMilestones: primaryMilestoneTitles, declaration: homeProjectDeclaration(),
    roadmapItems: roadmapItemsOf, roadmapField: roadmapFieldOf, ...deps,
  };
}

/** The refusals after the tracker is chosen, and the plan the filing is made from. Nothing is filed here, so a refusal leaves nothing behind. */
function planIssue(argv: string[], ctx: ReturnType<typeof mergeIssueDeps>, filing: { body: string; session: string; tracker: Tracker; }) {
  const { run, milestones, primaryMilestones, loadLanesConfig, roadmapItems, roadmapField, declaration } = ctx;
  const { body, session, tracker } = filing;
  // #1158: AFTER the refusals and BEFORE anything is filed. None of these stops the filing -- see
  // `unrecognisedRegionWarning` for why a warning rather than a refusal -- but the author sees them while they
  // still have the body in front of them, which is the only moment each line is cheap to act on. They answer
  // different questions about one body and a body can trip several: all are printed, never chosen between.
  // #2035: the acceptance-side three (`regionClosureWarning`, `quotedTestCountWarning`,
  // `malformedAcceptanceCommandWarning`) join the four Region/waiting ones in `filingWarnings`.
  const umbrella = blockedByRefusal((body as string), argv, { read: (number) => readBlocker(number, run, tracker.repo) })
    ?? unsplitDoneWhenRefusal((body as string), { declared: { blockedBy: blockedByNumbers(argv), labels: labelValuesFromArgv(argv) } }); // #4640: a Done-when no engineer can finish
  if (umbrella) {
    process.stderr.write(`${umbrella}\n`);
    return 1;
  }
  const blast = blastRadiusOf((body as string), run, declaration); // #4601: before anything is filed, so a refusal leaves nothing behind
  if (blast.refusal) {
    process.stderr.write(`${blast.refusal}\n`);
    return 1;
  }
  if (blast.warning) process.stderr.write(`${blast.warning}\n`);
  for (const warning of filingWarnings((body as string), argv)) {
    process.stderr.write(`row-file: ${warning}\n`);
  }
  // #883: THE LANE(S), DERIVED BEFORE ANYTHING IS FILED -- see `laneLabelsOrRefusal`'s own header for why
  // a missing/malformed `docs/lane-ownership.json` refuses here rather than guessing.
  const laneResult = laneLabelsOrRefusal((body as string), loadLanesConfig, argv);
  if (!laneResult.ok) {
    process.stderr.write(`${laneResult.message}\n`);
    return 1;
  }
  const laneLabels = laneResult.laneLabels;
  // #1011: BEFORE `gh issue create`, so a refusal leaves nothing behind. See `milestoneRefusal`.
  const releaseRefusal = declaresRelease(argv)
    ? primaryMilestoneRefusal(argv, (body as string), tracker, declaration, { primaryMilestones, run }) // #4378
    : undeclaredReleaseRefusal(tracker, declaration, { run, milestones });
  if (releaseRefusal) {
    process.stderr.write(`${releaseRefusal}\n`);
    return 1;
  }
  const duplicate = duplicateTitleRefusal(argv, tracker, run); // #4294: before the create call, so a refusal leaves nothing behind
  if (duplicate) {
    process.stderr.write(`${duplicate}\n`);
    return 1;
  }
  // #4603: A SESSION HOLDING A CLAIMED SWEEP FILES NO FOLLOW-UP INTO ITS AREA UNTIL THE MERGE, refused before the create call like the duplicate title above -- the one filing path that can read both the session and the sweep.
  const sweepHeld = sweepFilingAtFiling({ session, body: (body as string), reads: { run: rows().argumentsRunOf(run), repo: tracker.repo, repos: declaration.code } });
  if (sweepHeld) {
    process.stderr.write(`${sweepHeld}\n`);
    return 1;
  }
  // #516: the epic's value is read and the flag judged BEFORE the create call, so a refusal leaves nothing behind.
  const roadmap = roadmapPlan(argv, tracker, { run, roadmapItems, roadmapField });
  if ("refusal" in roadmap) {
    process.stderr.write(`${roadmap.refusal}\n`);
    return 1;
  }
  if (roadmap.warning !== null) process.stderr.write(`${roadmap.warning}\n`);
  const boarding = boardingFor(argv);
  // #844: THE BOARD LABEL IS NOT ADDED HERE -- see `boardAndVerify`'s own header for why it has to wait
  // until AFTER the Project Status is set, not merely after the issue exists. The lane label(s) travel
  // with it for the identical reason and the same simplicity: one label-add step, not two.
  // #1130: the label alone must not leave the row out of the milestone that says the same thing.
  // #1322: the board and lane labels are this tool's to apply, after the Status move. A filer's copy of either is
  // dropped from the create call rather than landing at creation beside them -- a `ready` there is #867's refusal.
  const filedArgv = filedInTracker(withFiledBy(withoutLabels(releaseArgvFor(withKindLabel(argv), tracker, declaration), [...BOARD_LABELS, ...laneLabels]), session,
    appendDistinctFrom((body as string), argv)), tracker, declaration);
  return { session, tracker, declaration, blast, laneLabels, roadmap, boarding, filedArgv };
}

/**
 * #516: WHAT THE FILING OWES THE BOARD'S `Roadmap` FIELD, decided BEFORE anything is filed so a refusal leaves nothing behind.
 * No `--parent=` and no flag: nothing. A parent whose epic has a value: `--roadmap=` must name one of the board's options, and is refused with
 * the list when absent or unknown. A parent whose epic has NO value: nothing changes (a `--roadmap=` given anyway is still checked and set,
 * since an ignored flag that reports success is the defect `refuseUnknownFlags` exists to prevent).
 * @param argv the filing's arguments, from which `--parent=` and `--roadmap=` are read
 * @param tracker the tracker the row is filed into
 * @param deps the injected reads
 * @param deps.run the `gh` call, the real one unless a test hands it another
 * @param deps.roadmapItems the reader of a row's board items
 * @param deps.roadmapField the reader of the board's Roadmap field
 * @returns
 */
export function roadmapPlan(argv: string[], tracker: Tracker, deps: { run: typeof defaultRun; roadmapItems: typeof roadmapItemsOf; roadmapField: typeof roadmapFieldOf }): RoadmapPlan {
  const parent = parentFromArgv(argv);
  const given = roadmapFromArgv(argv);
  if (parent === null) return { set: null, warning: null };
  const ref = parentRef(parent, tracker.repo);
  if (ref === null) return { refusal: `row-file: REFUSING to file -- \`--parent=${parent}\` is not a row number, an issue URL or \`owner/repo#n\`, so its Roadmap value cannot be read. Nothing was filed.` };
  const epic = attempt(() => epicRoadmapValue(deps.roadmapItems(ref, deps.run), tracker));
  if (!epic.ok) return unreadEpicRefusal(ref, epic.error);
  if (epic.value === null && given === null) return { set: null, warning: null };
  return plannedValue({ ref, tracker, given, epicValue: epic.value }, deps);
}

function plannedValue(asked: RoadmapAsk, deps: Parameters<typeof roadmapPlan>[2]): RoadmapPlan {
  const read = attempt(() => deps.roadmapField(asked.tracker, deps.run));
  if (!read.ok) return unreadFieldRefusal(asked.tracker, read.error);
  const field = read.value;
  if (field === null) return missingFieldRefusal(asked);
  const option = asked.given === null ? undefined : optionNamed(field, asked.given);
  if (option === undefined) return unnamedOptionRefusal(asked, field);
  return { set: { field, option }, warning: differingValueWarning(asked, option.name) };
}

/** Files the planned row: the create call, then the read-back that confirms the board, the labels and the roadmap value landed. */
function fileIssue(planned: PlannedRow, ctx: ReturnType<typeof mergeIssueDeps>): number {
  const created = attempt(() => createPlannedIssue(planned, ctx));
  if (!created.ok) return reportNothingFiled(created.error);
  const url = created.value;
  const issueNumber = issueNumberFromUrl(url);
  if (issueNumber === null) return reportUnreadNumber(url);
  const problem = boardOrExplain({ issueNumber, url }, planned, ctx) ?? setRoadmapOrExplain(issueNumber, planned, ctx);
  if (problem !== null) return reportUnfinished(problem);
  return announceFiled(issueNumber, planned);
}

type PlannedRow = Exclude<ReturnType<typeof planIssue>, number>;

function createPlannedIssue({ tracker, declaration, filedArgv }: PlannedRow, { spawnGh, run, ensureLabels }: ReturnType<typeof mergeIssueDeps>): string {
  ensureReleaseLabel(filedArgv, tracker, declaration, { run, ensureLabels });
  if (kindLabelOf(filedArgv) !== null) ensureLabels([DEFECT_LABEL], { run, repo: tracker.repo }); // #4123: `gh issue create` refuses a label the repository lacks
  return spawnGh(filedArgv);
}

function boardOrExplain(created: { issueNumber: number; url: string }, planned: PlannedRow, ctx: ReturnType<typeof mergeIssueDeps>): string | null {
  const { session, tracker, laneLabels, boarding, filedArgv } = planned;
  const { run, fetchBoardStatus, fetchLabels, moveStatus, ensureLabels } = ctx;
  const result = boardAndVerify({ ...created, boarding, session, laneLabels, tracker,
    ...releaseExpectation(filedArgv) }, { run, fetchBoardStatus, fetchLabels, moveStatus, ensureLabels });
  return result.ok ? null : `row-file: ${result.message}\n`;
}

/** `#516`: a failed set of the value is a failure, not a warning. `issueNumber`, `planned` and `ctx` are the filed row's. */
function setRoadmapOrExplain(issueNumber: number, { tracker, roadmap }: PlannedRow, { run, roadmapItems }: ReturnType<typeof mergeIssueDeps>): string | null {
  if (roadmap.set === null) return null;
  const failed = setRoadmapValue(issueNumber, tracker, roadmap.set, { run, roadmapItems });
  if (failed === null) return null;
  return `row-file: FILED as #${issueNumber} and boarded, but its \`${ROADMAP_FIELD}\` could not be set to \`${roadmap.set.option.name}\` -- ${failed}. `
    + `Set it by hand: gh project item-edit --id <item> --project-id ${roadmap.set.field.projectId} --field-id ${roadmap.set.field.fieldId} `
    + `--single-select-option-id ${roadmap.set.option.id}\n`;
}

function announceFiled(issueNumber: number, { tracker, blast }: PlannedRow): number {
  if (blast.note) process.stderr.write(`${blast.note}\n`);
  process.stdout.write(`https://github.com/${tracker.repo}/issues/${issueNumber}\n`);
  return 0;
}

/**
 * #516: SET THE VALUE ON THE ROW'S ITEM ON THE BOARD IT WAS BOARDED TO, and read it back. A failed set, or a read-back that disagrees, is a
 * failure the caller reports and exits non-zero on; it is never a warning. `null` is success.
 * @param issueNumber the row's issue number
 * @param tracker the tracker the row belongs to
 * @param set the board field and option to set
 * @param set.field the board field, by its project and field ids
 * @param set.option the option to set, by id and name
 * @param set.option.id the option's id
 * @param set.option.name the option's name
 * @param deps the run and the board-item reads this call injects
 * @param deps.run the `gh` call, the real one unless a test hands it another
 * @param deps.roadmapItems the reader of the row's board items
 * @returns
 */
export function setRoadmapValue(issueNumber: number, tracker: Tracker, set: { field: RoadmapField; option: { id: string; name: string } }, deps: { run: typeof defaultRun; roadmapItems: typeof roadmapItemsOf }): string | null {
  try {
    return setThenReadBack({ issueNumber, tracker, set }, deps);
  } catch (error) {
    return (error as Error).message;
  }
}

function setThenReadBack({ issueNumber, tracker, set }: { issueNumber: number; tracker: Tracker; set: Parameters<typeof setRoadmapValue>[2] },
  deps: Parameters<typeof setRoadmapValue>[3]): string | null {
  const itemOnBoard = () => deps.roadmapItems({ repo: tracker.repo, number: issueNumber }, deps.run).find((item) => isOnBoardOf(item, tracker));
  const item = itemOnBoard();
  if (item === undefined) return `#${issueNumber} is not an item of ${tracker.board.owner}/projects/${tracker.board.number}`;
  setItemValue(item.id, set, deps.run);
  const after = itemOnBoard()?.value ?? null;
  return after === set.option.name ? null : `the read-back shows \`${ROADMAP_FIELD}\` = ${after === null ? "no value" : `\`${after}\``}, not \`${set.option.name}\``;
}

function setItemValue(itemId: string, set: Parameters<typeof setRoadmapValue>[2], run: typeof defaultRun): void {
  const code = rows();
  code.setBoardItemOption({ itemId, projectId: set.field.projectId, fieldId: set.field.fieldId, optionId: set.option.id, run: code.argumentsRunOf(run) });
}

// #2111: PROMOTION -- the SECOND act this file owns, and the one that was three separate hand writes.
//
// Filing gets a row's label and its board Status right in one act, and says so in this file's own header.
// Promoting one did not exist here at all: `gh issue edit --add-label ready`, `gh issue edit
// --remove-label backlog`, and a Status move to `Ready`, typed by hand, in any order, by whoever
// remembered. Miss the second and the row carries `backlog` AND `ready`, which nothing reported --
// measured 2026-09-23 on #2050 and #2110, both in that state for roughly 25 minutes, both found by a
// person rather than by a check.
//
// WHAT THAT COSTS IS NOT WHAT IT LOOKS LIKE. `backlog` is not in `work-gate.ts`'s `NOT_PICKABLE`, so a
// doubly-labelled row is still offered and still claimable -- nobody is hidden. The cost is DOUBLE-COUNTED
// STOCK: `readPromotableRows` reads `--label backlog` SERVER-SIDE and then filters only on `NOT_STARTABLE`
// and `waitingOn`, neither of which excludes `ready`. A promoted row that keeps `backlog` is counted as
// promotable backlog WHILE ALSO BEING READY, which distorts exactly the two judgments keyed on those
// populations (`ready-queue-empty`, `lane-backlog-unpromoted`) -- the same shape as #1899 and #1804's
// `meta` case, both recorded in the comments around that very function.
//
// FIXED AT THE SOURCE, NOT IN EVERY READER (`ceo`'s direction, 2026-09-23). Teaching `readPromotableRows`
// to ignore a row carrying `ready` would leave the row wrong on the board, in the Ready lane view, in the
// WIP count and in the audit, and would fix only the one reader that happened to be measured.

// agent-org#1017: JEV'S READING OF A SPEC THAT WAS PROMOTED. A WARNING, NEVER A BLOCK.
// Asked AFTER the promotion landed and its lint passed (`main` calls it on exit 0), so it cannot change what the promotion did. A score under
// `SPEC_REVIEW_THRESHOLD` puts `spec:review` on the row and wakes `product-manager` the way every ruling is asked for: a comment that asks, then
// `answer:product-manager`. No provider, the use switched off, a refusal or a fallback is no reading and adds nothing (`reviewSpec`).

// #3330: BOARDING -- the THIRD act this file owns, for a row that EXISTS and is on no board.
//
// `a11ign/a11ign#3328`'s host timer sweeps open `regression` rows the outsider job filed under
// `github.token`, which cannot resolve Project 1: each exists with no Project item, no Status, no `ready`
// and no lane label. Filing boards (`boardAndVerify`) but is reachable only from `gh issue create`;
// `--promote` takes an existing number but only moves the Status, and `gh` answers "is not an item in
// project" for an issue never added. This is `boardAndVerify` reached from an existing number.

