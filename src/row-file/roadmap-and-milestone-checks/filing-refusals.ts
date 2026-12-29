/**
 * The refusals and routings a row meets before it is filed: its milestone, its lanes and acceptance routing, its blast radius, and the release it declares.
 */
import { declarationDisagreement, fleetOrLabAcceptance, untrimmedFleetMention } from "../../acceptance-commands/command-classes-and-declarations.ts";
import { PRIMARY_MILESTONE_LINE } from "../../org-health/thresholds.ts";
import type { loadLanes } from "../../ownership/lane-ownership.ts";
import { rows } from "../../plugins/rows.ts";
import { REPO } from "../../project/project-identity.ts";
import { FLEET_QUESTION, LANE_ANY_LABEL, LANE_PREFIX, LANES_FILE_PATH, OUT_OF_RELEASE_LABEL as OUT_OF_RELEASE, OUT_OF_RELEASE_MILESTONE } from "../../project/project-vocabulary.ts";
import { declaredRegionFiles } from "../../specs/region-paths.ts";
import { blastRadiusGate, ghBlastReads } from "../../trunk/blast-radius.ts";
import type { BlastVerdict } from "../../trunk/blast-radius.types.ts";
import { adopterRowKind, isAdopterFacingDeclared } from "../../work-gate/org-health/milestone-clock-rows.ts";
import type { Tracker } from "../issue-body-and-region-checks.types.ts";
import { defaultRun } from "../issue-body-and-region-checks/command-run.ts";
import { laneLabelsFor } from "../region-lane-labels.ts";
import { labelRefusal } from "../title-kind-and-label-refusals.ts";
import { isSameLabel } from "../title-kind-and-label-refusals/label-arguments.ts";
import { milestoneFromArgv, milestoneRefusal } from "../title-kind-and-label-refusals/release-declaration.ts";
import { isSameTracker } from "../title-kind-and-label-refusals/tracker-choice.ts";
import type { LaneLabelsResult, PrimaryMilestoneReads, PrimaryMilestoneTitlesOptions, RoutingDisagreement, UndeclaredReleaseReads, UntrimmedPattern } from "./filing-refusals.types.ts";
import type { TrackerDeclaration } from "./index.types.ts";

/**
 * Only the home tracker has milestones: another tracker has no "Out of release" milestone, so asking its `gh` for one would fail the filing.
 * @param tracker the tracker the row is filed into
 * @param declaration the declaration, whose first tracker is the home one
 * @param declaration.tracker the declared trackers, the home one first
 * @returns whether the row uses the home tracker's milestone rule
 */
export const hasMilestones = (tracker: Tracker, { tracker: trackers }: TrackerDeclaration): boolean => isSameTracker(tracker, trackers[0]);

/**
 * #4378: AN ORG ROW IS NOT FILED INTO THE PRIMARY MILESTONE. The milestone's open-row count was read as progress, and org rows filed into it hid a product stall (the chairman, 2026-10-09). The row is judged by
 * `adopterRowKind`, #3820's `rowKind` over the repositories not declared `adopterFacing: false`; the refusal names the Region entry that made it org and the two ways out. A Region that cannot be read is org by
 * `rowKind`'s own word and is refused saying so. (An `epic` never reaches this: it takes its state label after filing, and the clock does not judge one.) DORMANT until the declaration names `adopterFacing` once, and for a tracker with no
 * milestones of its own. A milestone list that cannot be read files the row with a warning: the clock (`milestoneClockFact`) does not count an org row either way.
 * @param argv the filing's arguments, from which the milestone is read
 * @param body the row's body, read for its `## Region` section
 * @param options @returns {string | null}
 * @param options.tracker the tracker the row is filed into
 * @param options.declaration the adopter declaration, which judges the row's kind
 * @param options.primaryMilestones the reader of the tracker's primary milestone titles
 * @param options.run the `gh` call, the real one unless a test hands it another
 */
export function primaryMilestoneRefusal(argv: string[], body: string, { tracker, declaration, primaryMilestones, run }: PrimaryMilestoneReads): string | null {
  const milestone = milestoneFromArgv(argv);
  if (milestone === null || !hasMilestones(tracker, declaration) || !isAdopterFacingDeclared(declaration)) return null;
  const primaries = primaryMilestones({ run, repo: tracker.repo });
  if (primaries === null) return warnUnreadMilestones(tracker.repo, milestone);
  if (primaries.every((title) => !isSameLabel(title, milestone))) return null;
  const { kind, because } = adopterRowKind(declaredRegionFiles(body), declaration);
  if (kind === "adopter") return null;
  return orgRowInPrimaryRefusal(milestone, because);
}

function warnUnreadMilestones(repository: string, milestone: string): null {
  process.stderr.write(`row-file: warning: could not read ${repository}'s milestones, so whether "${milestone}" is the primary one was not checked.\n`);
  return null;
}

function orgRowInPrimaryRefusal(milestone: string, because: string | null): string {
  return `row-file: REFUSING to file an org row into the primary milestone "${milestone}" -- nothing was sent to GitHub.\n`
    + `  The milestone holds adopter-facing rows only (#4378), and this row is not one: ${because}.\n`
    + `  Either: --milestone "${OUT_OF_RELEASE_MILESTONE}" --label ${OUT_OF_RELEASE} -- the row is org work and is outside the release\n`
    + "  Or:     the tracker the row belongs in (`--tracker=<key>`), if it is not this project's work at all";
}

/**
 * #4378: THE TITLES OF THE TRACKER'S OPEN MILESTONES WHOSE DESCRIPTION CARRIES THE `Primary: yes` LINE -- the milestone is data `ceo` sets (#4231), never a title this file knows. `null` when the list
 * could not be read, which is "could not say" and not "none". `primaryMilestoneRefusal` files on `null` rather than refusing on a read it could not make.
 * @param [deps] @returns {string[] | null}
 * @param deps.run the run
 * @param deps.repo the string
 */
export function primaryMilestoneTitles({ run = defaultRun, repo: repository = REPO }: PrimaryMilestoneTitlesOptions = {}): string[] | null {
  try {
    const code = rows();
    return primaryTitlesAmong(code.milestonesOf({ repo: repository, run: code.argumentsRunOf(run) }));
  } catch {
    return null;
  }
}

function primaryTitlesAmong(listed: ReturnType<ReturnType<typeof rows>["milestonesOf"]>): string[] {
  return listed.filter((milestone) => PRIMARY_MILESTONE_LINE.test(String(milestone.description ?? ""))).map((milestone) => String(milestone.title ?? ""));
}

/**
 * The refusal for a filing that declares no release: the milestone one, naming the home tracker's milestones, or for any other tracker the label-only one, which reads nothing.
 * @param tracker the tracker the row is filed into
 * @param declaration the declaration, which says whether the tracker uses milestones
 * @param declaration.tracker the declared trackers, the home tracker first
 * @param deps the reads this refusal makes
 * @param deps.run the `gh` call, the real one unless a test hands it another
 * @param deps.milestones the reader of the tracker's open milestones
 * @returns the refusal message
 */
export function undeclaredReleaseRefusal(tracker: Tracker, declaration: TrackerDeclaration, { run, milestones }: UndeclaredReleaseReads): string {
  if (hasMilestones(tracker, declaration)) return milestoneRefusal(milestones({ run, repo: tracker.repo }), tracker.repo);
  return `row-file: REFUSING to file a row that declares no release -- nothing was sent to GitHub.\n`
    + `  ${tracker.repo} has no release milestone: an org row says it is outside the release with \`--label ${OUT_OF_RELEASE}\`.`;
}

/**
 * The lane label(s) for this row, or the refusal to print. A missing or malformed lanes file refuses rather than guesses which lane the row belongs to, so nothing is filed on a guess.
 * The caller checks that `body` carries a `## Region` section, so `declaredRegionFiles` cannot return `null` here. The filer's own `--label` values are read against the lanes derived here, before anything is filed.
 * The acceptance is read too, because a row whose deliverable is not a commit carries no path lane, and a command that reaches the fleet or the lab names its owner directly.
 * @param body the row's body, which carries its `## Region` section
 * @param loadLanesConfig the reader of the lanes file
 * @param argv the filing's arguments, whose `--label` values are read
 * @returns the lane labels, or the refusal
 */
export function laneLabelsOrRefusal(body: string, loadLanesConfig: typeof loadLanes, argv: string[]): LaneLabelsResult {
  const lanes = loadLanesConfig();
  if (lanes === null) return { ok: false, message: unreadLanesRefusal() };
  const regionFiles = (declaredRegionFiles(body) as string[]);
  const laneLabels = laneLabelsFor(regionFiles, lanes);
  const fleetReason = fleetOrLabAcceptance(body);
  reportAcceptanceRouting(fleetReason, untrimmedFleetMention(body), declarationDisagreement(body));
  const routed = withAcceptanceLane(laneLabels, fleetReason);
  const labelProblem = labelRefusal(argv, routed);
  return labelProblem ? { ok: false, message: labelProblem } : { ok: true, laneLabels: routed };
}

function unreadLanesRefusal(): string {
  return `row-file: could not read ${LANES_FILE_PATH} (absent, empty or `
    + "malformed) -- refusing to guess which lane this row belongs to. Nothing was filed.";
}

/**
 * Says which pattern routed the row, or which one a trim swallowed without routing it. A paragraph that disclaims scope is named as a trim of its own, with what to do about each.
 * The row's own declared answer comes first, and where it disagrees with a pattern the line says which side won.
 * @param fleetReason the reason the Acceptance reaches the fleet or the lab, or `null`
 * @param untrimmed the pattern a trim swallowed, or `null`
 * @param disagreement the row's declared answer where it disagrees with the patterns, or `null`
 */
function reportAcceptanceRouting(fleetReason: string | null, untrimmed: UntrimmedPattern | null, disagreement: RoutingDisagreement | null) {
  if (disagreement) {
    process.stderr.write(`${disagreementLine(disagreement)}\n`);
    return;
  }
  if (fleetReason) {
    process.stderr.write(`row-file: lane:orchestrator added -- the Acceptance ${fleetReason}.\n`);
  } else if (untrimmed) {
    process.stderr.write(untrimmedRoutingLine(untrimmed));
  }
}

function untrimmedRoutingLine(untrimmed: UntrimmedPattern): string {
  const remedy = untrimmed.form === "bullet"
    ? "bullets are read as describing a test (#1912). If the row DOES it, write that step as a numbered clause"
    : "a paragraph declaring work OUT is read as disclaiming it (#1988). If the row DOES it, say so outside "
      + "that paragraph";
  return "row-file: NOT routed to orchestrator -- a "
    + `${untrimmed.form} in the Acceptance names something that ${untrimmed.reason}, and ${remedy}.\n`;
}

/**
 * The one stderr line for a declaration that disagrees with the patterns. Each shape names the question it quotes, which side won, and the one thing the filer can do about it.
 * @param disagreement the row's declared answer and the routing it disagrees with
 * @param disagreement.declared the answer the row declares, `yes` or `no`
 * @param disagreement.routed whether a pattern routed the row
 * @param disagreement.reason the pattern's reason, or `null`
 * @returns the line to print
 */
function disagreementLine({ declared, routed, reason }: RoutingDisagreement): string {
  const question = `"${FLEET_QUESTION}?"`;
  if (declared === "yes") return yesDeclaredLine(question);
  if (routed) return noDeclaredRoutedLine(question, reason);
  return noDeclaredUnroutedLine(question, reason);
}

function yesDeclaredLine(question: string): string {
  return `row-file: lane:orchestrator added -- the row declares "Yes" to ${question}, though no pattern in `
    + "the Acceptance names the fleet or the lab. A declaration outranks a pattern (#2175); if the answer "
    + "is wrong, change it.";
}

function noDeclaredRoutedLine(question: string, reason: string | null): string {
  return `row-file: lane:orchestrator added although the row declares "No" to ${question} -- the Acceptance `
    + `${reason}. A declaration silences only the named patterns, never an invocation (#2175); if the row `
    + "does not run it, say so without the command, and if it does, change the answer.";
}

function noDeclaredUnroutedLine(question: string, reason: string | null): string {
  return `row-file: NOT routed to orchestrator -- the row declares "No" to ${question}, and the Acceptance `
    + `names something that ${reason}. A declaration outranks a pattern (#2175). If the row DOES need it, `
    + "change the answer.";
}

/**
 * The derived lanes, plus `lane:orchestrator` when the Acceptance reaches the fleet or the lab, and `lane:any` dropped when it does. `lane:any` means no lane owns the row, so beside `lane:orchestrator` it contradicts it.
 * A path lane (`lane:ceo`) is kept: that pair is two real answers, whereas `lane:any` was an answer and its negation.
 * @param laneLabels the lanes derived from the paths, from `laneLabelsFor`
 * @param fleetReason the reason the Acceptance reaches the fleet or the lab, or `null`
 * @returns the lane labels to file with
 */
export function withAcceptanceLane(laneLabels: readonly string[], fleetReason: string | null): string[] {
  if (!fleetReason) return [...laneLabels];
  const owned = laneLabels.filter((label) => label !== LANE_ANY_LABEL);
  const orchestratorLane = `${LANE_PREFIX}orchestrator`;
  return owned.includes(orchestratorLane) ? owned : [...owned, orchestratorLane];
}

/**
 * How much of the tree this Region reserves, judged by `blast-radius.ts`. Over 20 files or 5 open rows and pull requests refuses unless the body declares a sweep. The reads go through `run`, so a test needs no network.
 * @param body the row's body, read for its Region
 * @param run the `gh` call, the real one unless a test hands it another
 * @param declaration the declaration the reads are scoped by
 * @returns the verdict
 */
export function blastRadiusOf(body: string, run: typeof defaultRun, declaration: Parameters<typeof ghBlastReads>[1]): BlastVerdict {
  return blastRadiusGate(body, ghBlastReads(run, declaration));
}
