/**
 * The refusals a filing meets before anything is sent, and the plan it is made from: the labels, the Roadmap value and the create call's arguments.
 */
import { appendDistinctFrom } from "../../../duplicate-row.ts";
import { rows } from "../../../plugins/rows.ts";
import { sweepFilingAtFiling } from "../../../readings/sweep-window.ts";
import { unsplitDoneWhenRefusal } from "../../../specs/unsplit-done-when.ts";
import { fileRefusalReason } from "../../issue-body-and-region-checks.ts";
import type { Tracker } from "../../issue-body-and-region-checks.types.ts";
import type { defaultRun } from "../../issue-body-and-region-checks/command-run.ts";
import { bodyFromArgv, withFiledBy } from "../../issue-body-and-region-checks/filing-arguments.ts";
import { filingWarnings } from "../../issue-body-and-region-checks/filing-warnings.ts";
import { blockedByNumbers, blockedByRefusal, readBlocker } from "../../issue-body-and-region-checks/waiting-and-blocked-by-checks.ts";
import { duplicateTitleRefusal, kindRefusal } from "../../title-kind-and-label-refusals.ts";
import { BOARD_LABELS, boardingFor } from "../../title-kind-and-label-refusals/board-choice.ts";
import { withKindLabel } from "../../title-kind-and-label-refusals/kind-label.ts";
import { labelValuesFromArgv, withoutLabels } from "../../title-kind-and-label-refusals/label-arguments.ts";
import { declaresRelease, outOfReleaseArgv } from "../../title-kind-and-label-refusals/release-declaration.ts";
import { blastRadiusOf, hasMilestones, laneLabelsOrRefusal, primaryMilestoneRefusal, undeclaredReleaseRefusal } from "../filing-refusals.ts";
import type { TrackerDeclaration } from "../index.types.ts";
import { printRefusal } from "../refusal-printing.ts";
import { roadmapPlan, roadmapWithoutParentRefusal } from "../roadmap-value.ts";
import type { BlastCheck, CheckedFiling, FilingFacts, LabelledFiling, PlanParts } from "./filing-plan.types.ts";
import type { mergeIssueDependencies } from "./filing-seams.ts";

/**
 * Puts the out-of-release argument on the create call only for a tracker that uses milestones.
 * @param argv the create call's arguments
 * @param tracker the tracker the row is filed into
 * @param declaration the declaration, which says whether the tracker uses milestones
 * @param declaration.tracker the declared trackers, the home tracker first
 * @returns the arguments the create call gets
 */
const releaseArgvFor = (argv: string[], tracker: Tracker, declaration: TrackerDeclaration): string[] => (hasMilestones(tracker, declaration) ? outOfReleaseArgv(argv) : argv);

/**
 * The home tracker runs `gh` as it always did. Any other tracker gets its own `--repo` appended last, because `gh` takes the last `--repo`, so a filer's own `--repo` cannot send the row somewhere its labels and board are not.
 * @param argv the create call's arguments
 * @param tracker the tracker the row is filed into
 * @param declaration the declaration, which says whether the tracker uses milestones
 * @param declaration.tracker the declared trackers, the home tracker first
 * @returns the arguments the create call gets
 */
const filedInTracker = (argv: string[], tracker: Tracker, declaration: TrackerDeclaration): string[] => (hasMilestones(tracker, declaration) ? argv : [...argv, "--repo", tracker.repo]);

export function checkFilingArguments(argv: string[], session: string | null): CheckedFiling {
  const unknownKind = kindRefusal(argv);
  if (unknownKind) return { refusal: unknownKind };
  if (!session) return { refusal: "row-file: --session=<name> is required -- Filed-by: is taken from the session "
    + "filing the row, never guessed and never left blank." };
  const body = bodyFromArgv(argv);
  const reason = fileRefusalReason(body) ?? roadmapWithoutParentRefusal(argv);
  if (reason) return { refusal: reason };
  return { body: body as string, session };
}

/**
 * The refusals after the tracker is chosen, and the plan the filing is made from. Nothing is filed here, so a refusal leaves nothing behind. The warnings are printed before anything is filed, while the author still has the body in front of them, and none of them stops the filing.
 * The sweep check is here because only this filing path can read both the session and the sweep. A filer's own board or lane label is dropped from the create call, because a `ready` label with no Status is refused, and the labels are applied after the Status move.
 * @param argv the filing's arguments
 * @param context the seams `mergeIssueDependencies` made
 * @param filing the body, session and tracker chosen so far
 * @param filing.body the row's body
 * @param filing.session the session filing the row
 * @param filing.tracker the tracker the row is filed into
 */
export function planIssue(argv: string[], context: ReturnType<typeof mergeIssueDependencies>, filing: FilingFacts) {
  const checked = checkBeforeLanes(argv, context, filing);
  if ("refusal" in checked) return printRefusal(checked.refusal);
  const lanes = laneLabelsOrRefusal(filing.body, context.loadLanesConfig, argv);
  if (!lanes.ok) return printRefusal(lanes.message);
  const refused = refusalAfterLanes(argv, context, filing);
  if (refused) return printRefusal(refused);
  return planRoadmapAndArgv(argv, context, { ...filing, blast: checked.blast, laneLabels: lanes.laneLabels });
}

function checkBeforeLanes(argv: string[], context: ReturnType<typeof mergeIssueDependencies>, filing: FilingFacts): BlastCheck {
  const umbrella = umbrellaRefusalOf(argv, context.run, filing);
  if (umbrella) return { refusal: umbrella };
  const blast = blastRadiusOf(filing.body, context.run, context.declaration);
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

function refusalAfterLanes(argv: string[], context: ReturnType<typeof mergeIssueDependencies>, filing: FilingFacts): string | null {
  const { body, session, tracker } = filing;
  const releaseRefusal = releaseRefusalOf(argv, context, filing);
  if (releaseRefusal) return releaseRefusal;
  const duplicate = duplicateTitleRefusal(argv, tracker, context.run);
  if (duplicate) return duplicate;
  return sweepFilingAtFiling({ session, body, reads: { run: rows().argumentsRunOf(context.run), repo: tracker.repo, repos: context.declaration.code } });
}

function releaseRefusalOf(argv: string[], context: ReturnType<typeof mergeIssueDependencies>, { body, tracker }: FilingFacts): string | null {
  const { run, milestones, primaryMilestones, declaration } = context;
  return declaresRelease(argv)
    ? primaryMilestoneRefusal(argv, body, { tracker, declaration, primaryMilestones, run })
    : undeclaredReleaseRefusal(tracker, declaration, { run, milestones });
}

function planRoadmapAndArgv(argv: string[], context: ReturnType<typeof mergeIssueDependencies>, parts: PlanParts) {
  const { session, tracker, blast, laneLabels } = parts;
  const roadmap = roadmapPlan(argv, tracker, { run: context.run, roadmapItems: context.roadmapItems, roadmapField: context.roadmapField });
  if ("refusal" in roadmap) return printRefusal(roadmap.refusal);
  if (roadmap.warning !== null) process.stderr.write(`${roadmap.warning}\n`);
  const boarding = boardingFor(argv);
  const filedArgv = filedArgvOf(argv, parts, context.declaration);
  return { session, tracker, declaration: context.declaration, blast, laneLabels, roadmap, boarding, filedArgv };
}

function filedArgvOf(argv: string[], { body, session, tracker, laneLabels }: LabelledFiling, declaration: TrackerDeclaration): string[] {
  const kindArgv = releaseArgvFor(withKindLabel(argv), tracker, declaration);
  const unlabelled = withoutLabels(kindArgv, [...BOARD_LABELS, ...laneLabels]);
  const filed = withFiledBy(unlabelled, session, appendDistinctFrom(body, argv));
  return filedInTracker(filed, tracker, declaration);
}

export type PlannedRow = Exclude<ReturnType<typeof planIssue>, number>;
