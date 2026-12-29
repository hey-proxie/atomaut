/**
 * The refusals a filing meets on its title, its `--kind` and its labels, before anything is sent: a title already open, a kind nobody knows, and labels that
 * contradict the ones `row-file` applies. The reading of the arguments and the read-back of the filed row are in `title-kind-and-label-refusals/`.
 */
import { READY_LABEL, STATE_LABELS } from "../claims/claim-labels.ts";
import { BACKLOG_LABEL, LANE_PREFIX, LANES_FILE_PATH } from "../project/project-vocabulary.ts";
import type { Tracker } from "./issue-body-and-region-checks.types.ts";
import type { defaultRun } from "./issue-body-and-region-checks/command-run.ts";
import { titleFromArgv } from "./issue-body-and-region-checks/filing-arguments.ts";
import { ALLOW_SAME_TITLE_FLAG, KIND_LABELS } from "./issue-body-and-region-checks/filing-flags.ts";
import { openRowTitled } from "./issue-body-and-region-checks/same-title-rows.ts";
import { boardingFor } from "./title-kind-and-label-refusals/board-choice.ts";
import { kindValuesFromArgv } from "./title-kind-and-label-refusals/kind-label.ts";
import { isSameLabel, labelValuesFromArgv } from "./title-kind-and-label-refusals/label-arguments.ts";

/**
 * The refusal at the door for a title an open row in the same tracker already carries, the second copy of a filing run launched twice. `null` lets the filing go on: no title, the override given, or no open row has it. A read that failed refuses, since it cannot say there is no twin.
 * @param argv the arguments the filing was asked with
 * @param tracker the tracker the row is filed in
 * @param run the runner that reads the open rows
 */
export function duplicateTitleRefusal(argv: string[], tracker: Tracker, run: typeof defaultRun): string | null {
  const title = titleFromArgv(argv);
  if (title === null || argv.includes(ALLOW_SAME_TITLE_FLAG)) return null;
  const found = openRowTitled(title, tracker.repo, run);
  if (found === null) return null;
  if (found === "unreadable") {
    return `row-file: REFUSING to file -- the open rows of ${tracker.repo} could not be read, so whether one already has the title "${title.trim()}" is unknown. `
      + `Nothing was filed. Run it again; to file without the check, pass \`${ALLOW_SAME_TITLE_FLAG}\` (#4294).`;
  }
  return `row-file: REFUSING to file -- an open row #${found.number} already has this title ("${title.trim()}") in ${tracker.repo}. If this is a retry, `
    + `#${found.number} is the row you filed. To file a second row on purpose, change the title or pass \`${ALLOW_SAME_TITLE_FLAG}\`. Nothing was filed (#4294).`;
}

/**
 * The refusal for a `--kind` this tool does not know, or null. It runs before anything is filed.
 * @param argv the arguments the filing was asked with
 */
export function kindRefusal(argv: string[]): string | null {
  const unknown = kindValuesFromArgv(argv).filter((value) => !Object.hasOwn(KIND_LABELS, value));
  if (unknown.length === 0) return null;
  return `row-file: REFUSING to file -- \`--kind ${unknown.join(", ")}\` is not a kind this tool knows (${Object.keys(KIND_LABELS).join(", ")}). `
    + "Nothing was filed (#4123).";
}

/**
 * Refused before anything is filed, when the filer's own labels contradict the ones `row-file` applies: a typed lane that differs from the lane the Region derives,
 * since the merge guard would refuse the work that lane takes; and `ready` with `backlog` in any mix of `--ready` and `--label`, which has no reading.
 * A typed lane equal to a derived one is not refused; it is dropped from the create call, and the derived set is applied once, after the Status.
 * @param argv the arguments the filing was asked with
 * @param laneLabels the lane labels the Region derives
 * @returns the refusal, or null when the labels agree
 */
export function labelRefusal(argv: string[], laneLabels: readonly string[]): string | null {
  const given = labelValuesFromArgv(argv);
  return strayLaneRefusal(given, laneLabels) ?? readyWithBacklogRefusal(argv, given) ?? secondStateRefusal(argv, given);
}

function strayLaneRefusal(given: string[], laneLabels: readonly string[]): string | null {
  const stray = given.filter((label) => isSameLabel(label.slice(0, LANE_PREFIX.length), LANE_PREFIX)
    && laneLabels.every((derived) => !isSameLabel(derived, label)));
  if (stray.length > 0) return `row-file: REFUSING to file -- --label ${stray.join(", ")} is not the lane this row's Region derives `
    + `(${laneLabels.join(", ")}). The lane label is derived from ${LANES_FILE_PATH}, the file the merge `
    + "guard reads (#883), so a typed lane that differs would send the row to a lane that cannot merge it. Fix "
    + "the Region, or drop the --label. Nothing was filed.";
  return null;
}

function readyWithBacklogRefusal(argv: string[], given: string[]): string | null {
  if (boardingFor(argv).label === READY_LABEL && given.some((label) => isSameLabel(label, BACKLOG_LABEL))) {
    return `row-file: REFUSING to file -- this filing says both \`${READY_LABEL}\` and \`${BACKLOG_LABEL}\`. \`--ready\` (or `
      + `\`--label ${READY_LABEL}\`) boards it Ready; no board flag boards it Backlog. Give one. Nothing was filed.`;
  }
  return null;
}

/**
 * A filing gets exactly one state label, and `boardingFor` already gives it `backlog` or `ready`, so a `--label` naming another of
 * `STATE_LABELS` (`parked`, `epic`, `blocked`, `in-progress`) would be a second one. A state that is not the board label is set by the act that means it
 * (a claim, a hold, a parking) once the row exists.
 * @param argv the arguments the filing was asked with
 * @param given the filer's own labels
 * @returns the refusal, or null when there is no second state label
 */
function secondStateRefusal(argv: string[], given: string[]): string | null {
  const boarding = boardingFor(argv).label;
  const second = given.filter((label) => STATE_LABELS.some((state) => isSameLabel(state, label)) && !isSameLabel(label, boarding));
  if (second.length === 0) return null;
  return `row-file: REFUSING to file -- --label ${second.join(", ")} would give this row a SECOND state label beside \`${boarding}\`, which the filing writes itself. `
    + `A row is in exactly one of ${STATE_LABELS.join(", ")}; \`parked\` and \`epic\` REPLACE \`${BACKLOG_LABEL}\`, and the state that means it is set once the row exists. Drop the --label. Nothing was filed.`;
}
