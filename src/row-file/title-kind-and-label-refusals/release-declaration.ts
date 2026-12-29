/**
 * Whether a filing declares a release, by milestone or by the out-of-release label: reading it, completing the pair and refusing a row that declares neither.
 */
import { rows } from "../../plugins/rows.ts";
import { REPO } from "../../project/project-identity.ts";
import { OUT_OF_RELEASE_LABEL as OUT_OF_RELEASE, OUT_OF_RELEASE_MILESTONE } from "../../project/project-vocabulary.ts";
import { defaultRun } from "../issue-body-and-region-checks/command-run.ts";
import { kindLabelOf } from "./kind-label.ts";
import { isSameLabel, labelValuesFromArgv } from "./label-arguments.ts";
import type { OpenMilestonesOptions, ReleaseExpectation } from "./release-declaration.types.ts";

/**
 * The argv to file with: unchanged, unless this row declares itself out of release by one of the two facts that say so, in which case the other is added beside it.
 * Naming the out-of-release milestone asks to be outside every release, so the label is the other spelling of that same answer; a real milestone still gets no label, since only this one is two-faced.
 * @param argv the arguments the filing was asked with
 * @returns the arguments to file with
 */
export function outOfReleaseArgv(argv: string[]): string[] {
  const isByLabel = labelsOutOfRelease(argv);
  const milestone = milestoneFromArgv(argv);
  if (isByLabel && milestone === null) return [...argv, "--milestone", OUT_OF_RELEASE_MILESTONE];
  if (!isByLabel && saysOutOfRelease(milestone)) return [...argv, "--label", OUT_OF_RELEASE];
  return argv;
}

/**
 * Is this the milestone that says "outside every release"? Case is folded, as `labelsOutOfRelease` folds it, since a filer's
 * capitalisation is not a second fact. `outOfReleaseMilestone` is injectable so a test can compare against a fixture project's own title.
 * @param milestone the milestone the filing names, or null for none
 * @param outOfReleaseMilestone the title that means outside every release, a11ign's own by default
 */
export function saysOutOfRelease(milestone: string | null, outOfReleaseMilestone: string = OUT_OF_RELEASE_MILESTONE): boolean {
  return milestone !== null && isSameLabel(milestone, outOfReleaseMilestone);
}

/**
 * What the read-back expects of the release pair, taken from what was filed and never from what was typed: read from the filer's own argv, the half this tool adds is a field nothing confirms.
 * @param filedArgv the argv that reached `gh issue create`
 * @returns the milestone, release label and kind label the filed row should carry
 */
export function releaseExpectation(filedArgv: string[]): ReleaseExpectation {
  return { milestone: milestoneFromArgv(filedArgv),
    releaseLabel: labelsOutOfRelease(filedArgv) ? OUT_OF_RELEASE : null, kindLabel: kindLabelOf(filedArgv) };
}

/**
 * The milestone this filing asked for, or `null`: what the read-back expects to find on the filed row.
 * @param argv the arguments the filing was asked with
 * @returns the milestone title, or null when none was asked for
 */
export function milestoneFromArgv(argv: string[]): string | null {
  for (let argumentIndex = 0; argumentIndex < argv.length; argumentIndex += 1) {
    const value = milestoneAt(argv, argumentIndex);
    if (value !== undefined) return value || null;
  }
  return null;
}

/** The milestone the argument at `argumentIndex` of `argv` names, empty for a bare `--milestone=`, or `undefined` when it is no milestone argument. */
function milestoneAt(argv: string[], argumentIndex: number): string | undefined {
  const argument = argv[argumentIndex];
  if (argument.startsWith("--milestone=")) return argument.slice("--milestone=".length);
  const isMilestoneWithValue = (argument === "--milestone" || argument === "-m") && (argv[argumentIndex + 1] ?? "").length > 0;
  return isMilestoneWithValue ? argv[argumentIndex + 1] : undefined;
}

/**
 * Whether this filing says `out-of-release` by label, in any spelling `gh issue create` takes (`--label X`, `--label=X`, `-l X`, `-l=X`, a comma list, any case).
 * One predicate serves both `declaresRelease` and `outOfReleaseArgv`, since each carrying its own exact-spelling copy let `--label out-of-release,docs` be refused as declaring no release.
 * `outOfReleaseLabel` is injectable so a test can use a fixture project's own label.
 * @param argv the arguments the filing was asked with
 * @param outOfReleaseLabel the label that means outside every release, a11ign's own by default
 * @returns whether the filing carries that label
 */
export function labelsOutOfRelease(argv: string[], outOfReleaseLabel: string = OUT_OF_RELEASE): boolean {
  return labelValuesFromArgv(argv).some((label) => isSameLabel(label, outOfReleaseLabel));
}

/**
 * Whether the filing declares a release: by the out-of-release label, or by a milestone with a value. A `--milestone` flag with no value declares nothing, so the value is checked rather than the flag's presence.
 * @param argv the arguments the filing was asked with
 * @returns whether the filing declares a release
 */
export function declaresRelease(argv: string[]): boolean {
  if (labelsOutOfRelease(argv)) return true;
  return argv.some((_argument, argumentIndex) => milestoneAt(argv, argumentIndex));
}

/**
 * The repository's own open milestones, FETCHED rather than listed here: a literal list is a second copy of something GitHub already holds, and the day it drifts the refusal names milestones that do not exist. `null` when the list could not be read: the rule still stands, only the suggestion degrades.
 * @param options the runner and the tracker the row is filed in
 * @param options.run the runner that reads the milestones
 * @param options.repo the tracker the row is filed in, the home repository by default
 * @returns the open milestone titles, or null when they could not be read
 */
export function openMilestones({ run = defaultRun, repo: repository = REPO }: OpenMilestonesOptions = {}): string[] | null {
  try {
    const titles = milestoneTitlesIn(repository, run);
    return titles.length > 0 ? titles : null;
  } catch {
    return null;
  }
}

function milestoneTitlesIn(repository: string, run: typeof defaultRun): string[] {
  const { argumentsRunOf, milestoneTitlesOf } = rows();
  return milestoneTitlesOf({ repo: repository, run: argumentsRunOf(run) });
}

/**
 * The refusal is followable: it names both doors and, where it can, the exact milestones to choose from, and it never guesses one, since a tool's pick looks decided and a wrong one is worse than an absent one. It refuses before `gh issue create` runs, so a refusal leaves nothing behind; an unreadable list gets its own line, since inside the angle brackets it would read as garbage.
 * @param milestones the open milestone titles, or null when they could not be read
 * @param repository the tracker whose milestones these are, the home repository by default
 * @returns the refusal message
 */
export function milestoneRefusal(milestones: string[] | null, repository: string = REPO): string {
  const either = milestones === null
    ? `  Either: --milestone <a milestone> -- the list could not be read from here; \`gh api repos/${repository}`
      + "/milestones --jq '.[].title'` prints it"
    : `  Either: --milestone <one of ${milestones.map((m) => `"${m}"`).join(", ")}>`;
  return "row-file: REFUSING to file a row that declares no release -- nothing was sent to GitHub.\n"
    + "  The org's health check reads a row with neither a milestone nor `" + OUT_OF_RELEASE + "` as a "
    + "finding within thirty minutes, so a row filed without one is incomplete the moment it lands.\n"
    + `${either}\n`
    + `  Or:     --label ${OUT_OF_RELEASE}, if this row is genuinely outside the release.`;
}
