/**
 * Files a planned row: the create call, the board and Roadmap writes with their read-back, and what is said when one did not land.
 */
import { DEFECT_LABEL } from "../../../failures/defect-class-line.ts";
import { attempt } from "../../../lib/attempt.ts";
import { OUT_OF_RELEASE_LABEL as OUT_OF_RELEASE } from "../../../project/project-vocabulary.ts";
import { ROADMAP_FIELD } from "../../issue-body-and-region-checks/filing-flags.ts";
import { issueNumberFromUrl } from "../../title-kind-and-label-refusals/filing-read-back.ts";
import { kindLabelOf } from "../../title-kind-and-label-refusals/kind-label.ts";
import { labelsOutOfRelease, releaseExpectation } from "../../title-kind-and-label-refusals/release-declaration.ts";
import { boardAndVerify } from "../board-and-verify.ts";
import { hasMilestones } from "../filing-refusals.ts";
import { setRoadmapValue } from "../roadmap-value.ts";
import type { CreatedIssue, FailedCreate, ReleaseLabelArguments, RoadmapSetArguments } from "./file-planned-row.types.ts";
import type { PlannedRow } from "./filing-plan.ts";
import type { mergeIssueDependencies } from "./filing-seams.ts";

/**
 * Files the planned row: the create call, then the read-back that confirms the board, the labels and the roadmap value landed.
 * @param planned the row planned by `planIssue`
 * @param context the seams `mergeIssueDependencies` made
 * @returns the process exit code
 */
export function fileIssue(planned: PlannedRow, context: ReturnType<typeof mergeIssueDependencies>): number {
  const created = attempt(() => createPlannedIssue(planned, context));
  if (!created.ok) return reportNothingFiled(created.error);
  const url = created.value;
  const issueNumber = issueNumberFromUrl(url);
  if (issueNumber === null) return reportUnreadNumber(url);
  const problem = boardOrExplain({ issueNumber, url }, planned, context)
    ?? setRoadmapOrExplain({ issueNumber, tracker: planned.tracker, set: planned.roadmap.set, run: context.run, roadmapItems: context.roadmapItems });
  if (problem !== null) return reportUnfinished(problem);
  return announceFiled(issueNumber, planned);
}

/**
 * Makes the labels the create call names exist first, because `gh issue create` refuses a label the repository lacks.
 * @param planned the row planned by `planIssue`
 * @param planned.tracker the tracker the row is filed into
 * @param planned.declaration the declaration
 * @param planned.filedArgv the arguments the create call carries
 * @param context the create seams
 * @param context.spawnGh the `gh` call that creates the issue
 * @param context.run the `gh` call
 * @param context.ensureLabels the label ensurement
 * @returns the create call's stdout
 */
function createPlannedIssue({ tracker, declaration, filedArgv }: PlannedRow, { spawnGh, run, ensureLabels }: ReturnType<typeof mergeIssueDependencies>): string {
  ensureReleaseLabel({ filedArgv, tracker, declaration, run, ensureLabels });
  if (kindLabelOf(filedArgv) !== null) ensureLabels([DEFECT_LABEL], { run, repo: tracker.repo });
  return spawnGh(filedArgv);
}

/**
 * #4078: THE LABEL THE CREATE ITSELF CARRIES MUST EXIST IN THE TARGET before `gh issue create` names it, which refuses an unknown one. The
 * board and lane labels are made later by `boardAndVerify`; this is the one this tool writes at creation. Only for another tracker: the
 * home tracker has it, and creating the filer's OTHER labels would turn a typo into a new label.
 * @param releaseArguments the arguments the create itself carries, the tracker it is filed into, the declaration and the seams
 * @param releaseArguments.filedArgv the arguments the create itself carries
 * @param releaseArguments.tracker the tracker the row was filed into
 * @param releaseArguments.declaration the declaration, whose `tracker` list says whether this tracker uses milestones
 * @param releaseArguments.run the `gh` call, the real one unless a test hands it another
 * @param releaseArguments.ensureLabels the label ensurement, as `ensureLabelsOn` says it
 */
function ensureReleaseLabel({ filedArgv, tracker, declaration, run, ensureLabels }: ReleaseLabelArguments) {
  if (hasMilestones(tracker, declaration) || !labelsOutOfRelease(filedArgv)) return;
  ensureLabels([OUT_OF_RELEASE], { run, repo: tracker.repo });
}

function reportNothingFiled(error: unknown): number {
  process.stderr.write(`row-file: gh issue create failed -- nothing was filed. `
    + `${(error as Error).message}\n`);
  return (error as FailedCreate).status ?? 1;
}

function reportUnreadNumber(url: string): number {
  return reportUnfinished(`row-file: FILED, but could not read an issue number back from gh's own output `
    + `-- cannot board it or verify it. gh printed: ${url}\n`);
}

function reportUnfinished(problem: string): number {
  process.stderr.write(problem);
  return 2;
}

function boardOrExplain(created: CreatedIssue, planned: PlannedRow, context: ReturnType<typeof mergeIssueDependencies>): string | null {
  const { session, tracker, laneLabels, boarding, filedArgv } = planned;
  const { run, fetchBoardStatus, fetchLabels, moveStatus, ensureLabels } = context;
  const result = boardAndVerify({ ...created, boarding, session, laneLabels, tracker,
    ...releaseExpectation(filedArgv) }, { run, fetchBoardStatus, fetchLabels, moveStatus, ensureLabels });
  return result.ok ? null : `row-file: ${result.message}\n`;
}

/**
 * A failed set of the Roadmap value is a failure, not a warning, so the caller exits non-zero on it.
 * @param roadmapArguments the filed row, its tracker and Roadmap value, and the seams the set uses
 * @param roadmapArguments.issueNumber the filed row's issue number
 * @param roadmapArguments.tracker the tracker the row was filed into
 * @param roadmapArguments.set the Roadmap value to set, or `null` when the row owes none
 * @param roadmapArguments.run the `gh` call, the real one unless a test hands it another
 * @param roadmapArguments.roadmapItems the reader of a row's board items
 * @returns the message to print, or `null` when the value is set
 */
function setRoadmapOrExplain(roadmapArguments: RoadmapSetArguments): string | null {
  const { issueNumber, tracker, set, run, roadmapItems } = roadmapArguments;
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
