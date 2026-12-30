// @ts-check
/**
 * The one decider of whether a pull request is red. It is a leaf: it reads the newest checks and the hold labels, and nothing that reads it.
 */
import { newestPerName } from "../../ci/newest-check-run.ts";
import { holdersOf } from "../../holds/hold-label.ts";
import type { BrokenChecksOptions, CheckedPr, LabelledPr, PrCheck, RedCheck, RollupPr } from "./red-pr.types.ts";

/** The conclusions that make a check red. A check still running, skipped or neutral is not red. */
export const RED_CONCLUSIONS = new Set(["FAILURE", "TIMED_OUT", "STARTUP_FAILURE", "ACTION_REQUIRED"]);

/**
 * The two jobs a `hold:` label turns red and nothing else does: `deliberateRefusals` (the job that runs `merge-guard.ts --ci-gate`) and
 * `gate`, which is red only because it `needs` it.
 */
export const HOLD_OWN_JOBS = Object.freeze(["deliberateRefusals", "gate"]);

/**
 * @param pr @returns {boolean} the label alone: a `hold:*` is on it
 * @param pr.labels the list
 */
const hasHolder = (pr: LabelledPr): boolean => holdersOf(labelNames(pr)).length > 0;

/**
 * `gh --json labels` gives `{ name }` objects; the gate's own fixtures give strings.
 * @param pr the pull request, whose labels are read
 * @returns the label names
 */
function labelNames(pr: LabelledPr): string[] {
  return (pr?.labels ?? []).map((label) => String((typeof label === "string" ? undefined : label?.name) ?? label));
}

/**
 * It is the one decider, so no two readers disagree about what a hold excuses. A count that takes a hold for a breakage is a number its source cannot say.
 * @param pr the object with `labels`, `statusCheckRollup`
 * @param pr.labels the list
 * @param pr.statusCheckRollup the list
 * @param [options] `{ holdStands }` as `brokenChecks` takes it (#2996). A NUMBER is taken too, because `.filter(isBrokenRed)` hands a function its
 *   index second, and a number has no `holdStands`: the default is the label.
 * @returns red for a reason a hold does not explain
 */
export function isBrokenRed(pr: CheckedPr, options?: BrokenChecksOptions | number): boolean {
  return brokenChecks(pr, typeof options === "object" && options?.holdStands ? options : undefined).length > 0;
}

/**
 * The red checks that are a BREAKAGE. A held PR's own two jobs are the hold speaking, so they are left out; every other red on it is real, and
 * the hold does not hide it. Without a hold nothing is left out: `deliberateRefusals` failing on an unheld PR is #294's head-vs-tip race or
 * #549's `Closes` mismatch, and that is a broken PR. A deliberate red trains people to skip the section, so a hold's own two jobs are not counted as breakage.
 *
 * `holdStands` IS WHETHER THE HOLD STILL EXCUSES (#2996). Its default is the label alone; a caller that knows whether the hold's
 * reason still stands passes it, so a hold whose reason is gone stops hiding the red it caused.
 * @param pr the object with `labels`, `statusCheckRollup`
 * @param pr.labels the list
 * @param pr.statusCheckRollup the list
 * @param [options]
 * @param options.holdStands `holdStands` IS WHETHER THE HOLD STILL EXCUSES (#2996).
 */
export function brokenChecks(pr: CheckedPr, { holdStands = hasHolder }: BrokenChecksOptions = {}) {
  const held = holdStands(pr);
  return redChecks(pr).filter((c) => !(held && HOLD_OWN_JOBS.includes(c.name)));
}

/**
 * Every red check on the head, narrowed to the newest run of each name (a superseded run is unioned into `statusCheckRollup`, and a re-run
 * that passed must clear the red).
 * @param pr the pull request, whose checks are read
 * @param pr.statusCheckRollup the checks on its head
 * @returns `failedAt` is NaN when GitHub gave no completion time
 */
export function redChecks(pr: RollupPr): RedCheck[] {
  return newestPerName(pr?.statusCheckRollup ?? [])
    .filter((c) => RED_CONCLUSIONS.has(c.conclusion ?? ""))
    .map((c) => ({ name: nameOf(c), failedAt: Date.parse(c.completedAt ?? "") }));
}

/** @param check @returns {string} a check run names itself `name`, a status context `context` */
function nameOf(check: PrCheck): string {
  return String(check?.name ?? check?.context ?? "");
}
