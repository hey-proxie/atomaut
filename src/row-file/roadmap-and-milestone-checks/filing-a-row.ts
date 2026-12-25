/**
 * Files one row: the tracker and the refusals before anything is read, the create call, then the board, label and Roadmap read-back that confirm the row landed.
 */
import { attempt } from "../../lib/attempt.ts";
import { flagValue } from "../../lib/cli-flags.ts";
import { DEFECT_LABEL } from "../../failures/defect-class-line.ts";
import { declaredRegionFiles } from "../../specs/region-paths.ts";
import { homeProjectDeclaration } from "../../project/project-config.ts";
import { rows } from "../../plugins/rows.ts";
import { fetchLabels as fetchIssueLabels } from "../../row-claim.ts";
import { rowTracker, trackerNamed } from "../../row-tracker.ts";
import { loadLanes } from "../../ownership/lane-ownership.ts";
import { unsplitDoneWhenRefusal } from "../../specs/unsplit-done-when.ts";
import { sweepFilingAtFiling } from "../../readings/sweep-window.ts";
import { appendDistinctFrom } from "../../duplicate-row.ts";
import { OUT_OF_RELEASE_LABEL as OUT_OF_RELEASE } from "../../project/project-vocabulary.ts";
import { absentRegionTopDirReason, blockedByNumbers, blockedByRefusal, bodyFromArgv, defaultRun, fileRefusalReason, filingWarnings, readBlocker, ROADMAP_FIELD, sessionFromArgv, TRACKER_FLAG, type Tracker, withFiledBy } from "../issue-body-and-region-checks.ts";
import { BOARD_LABELS, boardingFor, declaresRelease, duplicateTitleRefusal, fetchIssueBoardStatus, issueNumberFromUrl, kindLabelOf, kindRefusal, labelValuesFromArgv, labelsOutOfRelease, openMilestones, outOfReleaseArgv, releaseExpectation, roadmapFieldOf, roadmapItemsOf, withKindLabel, withoutLabels } from "../title-kind-and-label-refusals.ts";
import type { BlastVerdict } from "../../trunk/blast-radius.types.ts";
import { blastRadiusOf, laneLabelsOrRefusal, primaryMilestoneRefusal, primaryMilestoneTitles, undeclaredReleaseRefusal, usesMilestones } from "./filing-refusals.ts";
import { roadmapPlan, roadmapWithoutParentRefusal, setRoadmapValue, type RoadmapSet } from "./roadmap-value.ts";
import { ensureLabelsOn, moveTrackerStatus } from "./board-writes.ts";
import { boardAndVerify } from "./board-and-verify.ts";
import { printRefusal } from "./refusal-printing.ts";

/** The longest the filing waits for the `gh issue create`: it had no bound before it moved, and the code host's own 30 s cut would report "nothing was filed" for a create GitHub then applied, so the row would be filed twice. */
const FILE_ROW_CALL_MS = 600_000;

/**
 * Puts the out-of-release argument on the create call only for a tracker that uses milestones.
 * @param argv the create call's arguments
 * @param tracker the tracker the row is filed into
 * @param declaration the declaration, which says whether the tracker uses milestones
 * @param declaration.tracker the declared trackers, the home tracker first
 * @returns the arguments the create call gets
 */
const releaseArgvFor = (argv: string[], tracker: Tracker, declaration: { tracker: Tracker[]; }): string[] => (usesMilestones(tracker, declaration) ? outOfReleaseArgv(argv) : argv);

/**
 * The home tracker runs `gh` as it always did. Any other tracker gets its own `--repo` appended last, because `gh` takes the last `--repo`, so a filer's own `--repo` cannot send the row somewhere its labels and board are not.
 * @param argv the create call's arguments
 * @param tracker the tracker the row is filed into
 * @param declaration the declaration, which says whether the tracker uses milestones
 * @param declaration.tracker the declared trackers, the home tracker first
 * @returns the arguments the create call gets
 */
const filedInTracker = (argv: string[], tracker: Tracker, declaration: { tracker: Tracker[]; }): string[] => (usesMilestones(tracker, declaration) ? argv : [...argv, "--repo", tracker.repo]);

type CreateIssueSeams = {
  spawnGh?: (argv: string[]) => string; run?: typeof defaultRun;
  fetchBoardStatus?: typeof fetchIssueBoardStatus; fetchLabels?: typeof fetchIssueLabels;
  moveStatus?: typeof moveTrackerStatus; ensureLabels?: typeof ensureLabelsOn;
  loadLanesConfig?: typeof loadLanes; declaration?: Parameters<typeof rowTracker>[1] & { tracker: Tracker[]; };
  roadmapItems?: typeof roadmapItemsOf; roadmapField?: typeof roadmapFieldOf;
};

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
 * The tracker is chosen before anything reads a repository, because the blocker, the milestones, the labels and the board all live in it. A `--ready` row's directories are checked, and a backlog row's are not, since a backlog judgement can wait for pickup.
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
export function createIssue(argv: string[], deps: CreateIssueSeams = {}): number {
  const ctx = mergeIssueDeps(deps);
  const checked = checkFilingArguments(argv, sessionFromArgv(argv));
  if ("refusal" in checked) return printRefusal(checked.refusal);
  const chosen = trackerForFiling(argv, checked.body, ctx.declaration);
  if ("refusal" in chosen) return printRefusal(chosen.refusal);
  if (chosen.note !== null) process.stderr.write(`${chosen.note}\n`);
  const planned = planIssue(argv, ctx, { body: checked.body, session: checked.session, tracker: chosen.tracker });
  if (typeof planned === "number") return planned;
  return fileIssue(planned, ctx);
}

function checkFilingArguments(argv: string[], session: string | null): { refusal: string; } | { body: string; session: string; } {
  const unknownKind = kindRefusal(argv);
  if (unknownKind) return { refusal: unknownKind };
  if (!session) return { refusal: "row-file: --session=<name> is required -- Filed-by: is taken from the session "
    + "filing the row, never guessed and never left blank." };
  const body = bodyFromArgv(argv);
  const reason = fileRefusalReason(body) ?? roadmapWithoutParentRefusal(argv);
  if (reason) return { refusal: reason };
  return { body: body as string, session };
}

function trackerForFiling(argv: string[], body: string, declaration: Parameters<typeof chooseTracker>[2]): { tracker: Tracker; note: string | null; } | { refusal: string; } {
  const chosen = chooseTracker(argv, body, declaration);
  if ("refusal" in chosen || boardingFor(argv).status !== "Ready") return chosen;
  const absent = absentRegionTopDirReason(body, { code: declaration.code, trackerRepo: chosen.tracker.repo });
  return absent ? { refusal: absent } : chosen;
}

/**
 * The tracker this row is filed in: `--tracker=<key>` when given, else the one `rowTracker` reads off its Region. A key the project does not declare is refused before anything is filed, naming the keys it does.
 * The `note` is the one line printed when the Region could not be read and a choice was made: with one declared tracker there is no choice, and an explicit `--tracker=` never reads the Region.
 * @param argv the filing's arguments, from which `--tracker=` is read
 * @param body the row's body, read for its `## Region` section
 * @param declaration the project's declaration, whose trackers are the choices
 * @returns the tracker with the note to print, or the refusal
 */
export function chooseTracker(argv: string[], body: string, declaration: Parameters<typeof rowTracker>[1] & { tracker: Tracker[]; }): { tracker: Tracker; note: string | null; } | { refusal: string; } {
  const key = flagValue(argv, "tracker");
  if (key !== undefined) {
    const named = trackerNamed(declaration.tracker, key);
    return "refusal" in named ? named : { tracker: named.tracker, note: null };
  }
  const { tracker, unreadable } = rowTracker(declaredRegionFiles(body), declaration, declaration.tracker);
  return { tracker, note: unreadable ? unreadRegionNote(tracker, declaration) : null };
}

function unreadRegionNote(tracker: Tracker, declaration: { tracker: Tracker[]; }): string | null {
  if (declaration.tracker.length <= 1) return null;
  return `row-file: the Region could not be read (it names no path), so the row went to the org tracker, ${tracker.repo}. `
    + `Name the tracker with \`${TRACKER_FLAG}<key>\` if that is wrong.`;
}

/**
 * The seams `createIssue` takes, each defaulted to its real one: a test replaces any of them, and nothing else reads them. The defaults are one spread, not a default per property, because each default is its own branch for the complexity gate.
 * @param deps the seams a test replaces, merged over the real ones
 */
function mergeIssueDeps(deps: NonNullable<Parameters<typeof createIssue>[1]>) {
  return {
    spawnGh: spawnGhIssueCreate, run: defaultRun, fetchBoardStatus: fetchIssueBoardStatus,
    fetchLabels: fetchIssueLabels, moveStatus: moveTrackerStatus, ensureLabels: ensureLabelsOn,
    loadLanesConfig: loadLanes, milestones: openMilestones, primaryMilestones: primaryMilestoneTitles, declaration: homeProjectDeclaration(),
    roadmapItems: roadmapItemsOf, roadmapField: roadmapFieldOf, ...deps,
  };
}

/**
 * Every argument, unchanged, straight to the real `gh issue create`. Its stdout is captured rather than inherited, because the filing reads the created issue's URL to board and verify it.
 * @param argv the create call's arguments, unchanged
 * @returns gh's own stdout, trimmed
 */
function spawnGhIssueCreate(argv: string[]): string {
  const code = rows();
  return code.fileRowFromArguments({ argv, run: code.ownRunWithin(FILE_ROW_CALL_MS) });
}

type FilingFacts = { body: string; session: string; tracker: Tracker; };

/**
 * The refusals after the tracker is chosen, and the plan the filing is made from. Nothing is filed here, so a refusal leaves nothing behind. The warnings are printed before anything is filed, while the author still has the body in front of them, and none of them stops the filing.
 * The sweep check is here because only this filing path can read both the session and the sweep. A filer's own board or lane label is dropped from the create call, because a `ready` label with no Status is refused, and the labels are applied after the Status move.
 * @param argv the filing's arguments
 * @param ctx the seams `mergeIssueDeps` made
 * @param filing the body, session and tracker chosen so far
 * @param filing.body the row's body
 * @param filing.session the session filing the row
 * @param filing.tracker the tracker the row is filed into
 */
function planIssue(argv: string[], ctx: ReturnType<typeof mergeIssueDeps>, filing: FilingFacts) {
  const checked = checkBeforeLanes(argv, ctx, filing);
  if ("refusal" in checked) return printRefusal(checked.refusal);
  const lanes = laneLabelsOrRefusal(filing.body, ctx.loadLanesConfig, argv);
  if (!lanes.ok) return printRefusal(lanes.message);
  const refused = refusalAfterLanes(argv, ctx, filing);
  if (refused) return printRefusal(refused);
  return planRoadmapAndArgv(argv, ctx, { ...filing, blast: checked.blast, laneLabels: lanes.laneLabels });
}

function checkBeforeLanes(argv: string[], ctx: ReturnType<typeof mergeIssueDeps>, filing: FilingFacts): { refusal: string; } | { blast: BlastVerdict; } {
  const umbrella = umbrellaRefusalOf(argv, ctx.run, filing);
  if (umbrella) return { refusal: umbrella };
  const blast = blastRadiusOf(filing.body, ctx.run, ctx.declaration);
  if (blast.refusal) return { refusal: blast.refusal };
  if (blast.warning) process.stderr.write(`${blast.warning}\n`);
  for (const warning of filingWarnings(filing.body, argv)) {
    process.stderr.write(`row-file: ${warning}\n`);
  }
  return { blast };
}

function umbrellaRefusalOf(argv: string[], run: typeof defaultRun, { body, tracker }: FilingFacts): string | null {
  return blockedByRefusal(body, argv, { read: (number) => readBlocker(number, run, tracker.repo) })
    ?? unsplitDoneWhenRefusal(body, { declared: { blockedBy: blockedByNumbers(argv), labels: labelValuesFromArgv(argv) } });
}

function refusalAfterLanes(argv: string[], ctx: ReturnType<typeof mergeIssueDeps>, filing: FilingFacts): string | null {
  const { body, session, tracker } = filing;
  const releaseRefusal = releaseRefusalOf(argv, ctx, filing);
  if (releaseRefusal) return releaseRefusal;
  const duplicate = duplicateTitleRefusal(argv, tracker, ctx.run);
  if (duplicate) return duplicate;
  return sweepFilingAtFiling({ session, body, reads: { run: rows().argumentsRunOf(ctx.run), repo: tracker.repo, repos: ctx.declaration.code } });
}

function releaseRefusalOf(argv: string[], ctx: ReturnType<typeof mergeIssueDeps>, { body, tracker }: FilingFacts): string | null {
  const { run, milestones, primaryMilestones, declaration } = ctx;
  return declaresRelease(argv)
    ? primaryMilestoneRefusal(argv, body, { tracker, declaration, primaryMilestones, run })
    : undeclaredReleaseRefusal(tracker, declaration, { run, milestones });
}

function planRoadmapAndArgv(argv: string[], ctx: ReturnType<typeof mergeIssueDeps>, parts: FilingFacts & { blast: BlastVerdict; laneLabels: string[]; }) {
  const { session, tracker, blast, laneLabels } = parts;
  const roadmap = roadmapPlan(argv, tracker, { run: ctx.run, roadmapItems: ctx.roadmapItems, roadmapField: ctx.roadmapField });
  if ("refusal" in roadmap) return printRefusal(roadmap.refusal);
  if (roadmap.warning !== null) process.stderr.write(`${roadmap.warning}\n`);
  const boarding = boardingFor(argv);
  const filedArgv = filedArgvOf(argv, parts, ctx.declaration);
  return { session, tracker, declaration: ctx.declaration, blast, laneLabels, roadmap, boarding, filedArgv };
}

function filedArgvOf(argv: string[], { body, session, tracker, laneLabels }: FilingFacts & { laneLabels: string[]; }, declaration: { tracker: Tracker[]; }): string[] {
  return filedInTracker(withFiledBy(withoutLabels(releaseArgvFor(withKindLabel(argv), tracker, declaration), [...BOARD_LABELS, ...laneLabels]), session,
    appendDistinctFrom(body, argv)), tracker, declaration);
}

/**
 * Files the planned row: the create call, then the read-back that confirms the board, the labels and the roadmap value landed.
 * @param planned the row planned by `planIssue`
 * @param ctx the seams `mergeIssueDeps` made
 * @returns the process exit code
 */
function fileIssue(planned: PlannedRow, ctx: ReturnType<typeof mergeIssueDeps>): number {
  const created = attempt(() => createPlannedIssue(planned, ctx));
  if (!created.ok) return reportNothingFiled(created.error);
  const url = created.value;
  const issueNumber = issueNumberFromUrl(url);
  if (issueNumber === null) return reportUnreadNumber(url);
  const problem = boardOrExplain({ issueNumber, url }, planned, ctx)
    ?? setRoadmapOrExplain({ issueNumber, tracker: planned.tracker, set: planned.roadmap.set, run: ctx.run, roadmapItems: ctx.roadmapItems });
  if (problem !== null) return reportUnfinished(problem);
  return announceFiled(issueNumber, planned);
}

type PlannedRow = Exclude<ReturnType<typeof planIssue>, number>;

/**
 * Makes the labels the create call names exist first, because `gh issue create` refuses a label the repository lacks.
 * @param planned the row planned by `planIssue`
 * @param planned.tracker the tracker the row is filed into
 * @param planned.declaration the declaration
 * @param planned.filedArgv the arguments the create call carries
 * @param ctx the create seams
 * @param ctx.spawnGh the `gh` call that creates the issue
 * @param ctx.run the `gh` call
 * @param ctx.ensureLabels the label ensurement
 * @returns the create call's stdout
 */
function createPlannedIssue({ tracker, declaration, filedArgv }: PlannedRow, { spawnGh, run, ensureLabels }: ReturnType<typeof mergeIssueDeps>): string {
  ensureReleaseLabel({ filedArgv, tracker, declaration, run, ensureLabels });
  if (kindLabelOf(filedArgv) !== null) ensureLabels([DEFECT_LABEL], { run, repo: tracker.repo });
  return spawnGh(filedArgv);
}

/**
 * #4078: THE LABEL THE CREATE ITSELF CARRIES MUST EXIST IN THE TARGET before `gh issue create` names it, which refuses an unknown one. The
 * board and lane labels are made later by `boardAndVerify`; this is the one this tool writes at creation. Only for another tracker: the
 * home tracker has it, and creating the filer's OTHER labels would turn a typo into a new label.
 * @param args the arguments the create itself carries, the tracker it is filed into, the declaration and the seams
 * @param args.filedArgv the arguments the create itself carries
 * @param args.tracker the tracker the row was filed into
 * @param args.declaration the declaration, whose `tracker` list says whether this tracker uses milestones
 * @param args.declaration.tracker the declared trackers, of which this tracker is the first when the row uses milestones
 * @param args.run the `gh` call, the real one unless a test hands it another
 * @param args.ensureLabels the label ensurement, as `ensureLabelsOn` says it
 */
function ensureReleaseLabel({ filedArgv, tracker, declaration, run, ensureLabels }: { filedArgv: string[]; tracker: Tracker; declaration: { tracker: Tracker[]; }; run: typeof defaultRun; ensureLabels: typeof ensureLabelsOn; }) {
  if (usesMilestones(tracker, declaration) || !labelsOutOfRelease(filedArgv)) return;
  ensureLabels([OUT_OF_RELEASE], { run, repo: tracker.repo });
}

function reportNothingFiled(error: unknown): number {
  process.stderr.write(`row-file: gh issue create failed -- nothing was filed. `
    + `${(error as Error).message}\n`);
  return (error as { status?: number }).status ?? 1;
}

function reportUnreadNumber(url: string): number {
  return reportUnfinished(`row-file: FILED, but could not read an issue number back from gh's own output `
    + `-- cannot board it or verify it. gh printed: ${url}\n`);
}

function reportUnfinished(problem: string): number {
  process.stderr.write(problem);
  return 2;
}

function boardOrExplain(created: { issueNumber: number; url: string }, planned: PlannedRow, ctx: ReturnType<typeof mergeIssueDeps>): string | null {
  const { session, tracker, laneLabels, boarding, filedArgv } = planned;
  const { run, fetchBoardStatus, fetchLabels, moveStatus, ensureLabels } = ctx;
  const result = boardAndVerify({ ...created, boarding, session, laneLabels, tracker,
    ...releaseExpectation(filedArgv) }, { run, fetchBoardStatus, fetchLabels, moveStatus, ensureLabels });
  return result.ok ? null : `row-file: ${result.message}\n`;
}

/**
 * A failed set of the Roadmap value is a failure, not a warning, so the caller exits non-zero on it.
 * @param args the filed row, its tracker and Roadmap value, and the seams the set uses
 * @param args.issueNumber the filed row's issue number
 * @param args.tracker the tracker the row was filed into
 * @param args.set the Roadmap value to set, or `null` when the row owes none
 * @param args.run the `gh` call, the real one unless a test hands it another
 * @param args.roadmapItems the reader of a row's board items
 * @returns the message to print, or `null` when the value is set
 */
function setRoadmapOrExplain(args: { issueNumber: number; tracker: Tracker; set: RoadmapSet | null; run: typeof defaultRun; roadmapItems: typeof roadmapItemsOf }): string | null {
  const { issueNumber, tracker, set, run, roadmapItems } = args;
  if (set === null) return null;
  const failed = setRoadmapValue({ issueNumber, tracker, set, run, roadmapItems });
  if (failed === null) return null;
  return `row-file: FILED as #${issueNumber} and boarded, but its \`${ROADMAP_FIELD}\` could not be set to \`${set.option.name}\` -- ${failed}. `
    + `Set it by hand: gh project item-edit --id <item> --project-id ${set.field.projectId} --field-id ${set.field.fieldId} `
    + `--single-select-option-id ${set.option.id}\n`;
}

function announceFiled(issueNumber: number, { tracker, blast }: PlannedRow): number {
  if (blast.note) process.stderr.write(`${blast.note}\n`);
  process.stdout.write(`https://github.com/${tracker.repo}/issues/${issueNumber}\n`);
  return 0;
}
