// @ts-check
/**
 * This file may not reach `work-gate/pr-orders.ts`, which imports `work-gate.ts` back, because `org-retro.ts` is a leaf that `work-gate.ts` imports before any build.
 */
import { newestPerName } from "../ci/newest-check-run.ts";
import { holdersOf } from "../holds/hold-label.ts";

/** The conclusions that make a check red. A check still running, skipped or neutral is not red. */
export const RED_CONCLUSIONS = new Set(["FAILURE", "TIMED_OUT", "STARTUP_FAILURE", "ACTION_REQUIRED"]);

/**
 * The two jobs a `hold:` label turns red and nothing else does: `deliberateRefusals` (the job that runs `merge-guard.ts --ci-gate`) and
 * `gate`, which is red only because it `needs` it. THE SAME LIST AS `work-gate/pr-orders.ts`'s `HOLD_RED_JOBS`, copied because that file
 * cannot be imported from a leaf; `org-retro.test.ts` pins the two equal AND pins both to the jobs `ci.yml` defines.
 */
export const HOLD_OWN_JOBS = Object.freeze(["deliberateRefusals", "gate"]);

/**
 * @param pr @returns {boolean} the label alone: a `hold:*` is on it
 * @param pr.labels the list
 */
const hasHolder = (pr: { labels?: any[]; }): boolean => holdersOf(labelNames(pr)).length > 0;

/**
 * `gh --json labels` gives `{ name }` objects; the gate's own fixtures give strings.
 * @param pr the pull request, whose labels are read
 * @returns the label names
 */
function labelNames(pr: any): string[] {
  return (pr?.labels ?? []).map((label: any) => String(label?.name ?? label));
}

/**
 * Red ONLY because somebody holds it: at least one red check, every one of them the hold's own. Such a PR is reported on its own line and
 * never silently dropped, because a hold that outlives its reason is a PR nobody is looking at.
 * @param pr the pull request, its labels and its checks
 * @param pr.labels the labels on it
 * @param pr.statusCheckRollup the checks on its head
 */
export function isHeldRed(pr: { labels?: any[]; statusCheckRollup?: any[]; }) {
  return redChecks(pr).length > 0 && !isBrokenRed(pr);
}

/**
 * Every red check on the head, narrowed to the newest run of each name (a superseded run is unioned into `statusCheckRollup`, and a re-run
 * that passed must clear the red).
 * @param pr the pull request, whose checks are read
 * @param pr.statusCheckRollup the checks on its head
 * @returns `failedAt` is NaN when GitHub gave no completion time
 */
export function redChecks(pr: { statusCheckRollup?: any[]; }): { name: string; failedAt: number; }[] {
  return newestPerName(pr?.statusCheckRollup ?? [])
    .filter((c: any) => RED_CONCLUSIONS.has(c.conclusion ?? ""))
    .map((c: any) => ({ name: nameOf(c), failedAt: Date.parse(c.completedAt ?? "") }));
}

/** @param check @returns {string} a check run names itself `name`, a status context `context` */
function nameOf(check: any): string {
  return String(check?.name ?? check?.context ?? "");
}

/**
 * It is the one decider, so the report's count and its held line cannot disagree about what a hold excuses. A report that counts a hold as a breakage is a number its source cannot say.
 * @param pr the object with `labels`, `statusCheckRollup`
 * @param pr.labels the list
 * @param pr.statusCheckRollup the list
 * @param [options] `{ holdStands }` as `brokenChecks` takes it (#2996). TYPED `any` BECAUSE `.filter(isBrokenRed)` (`org-retro.ts`) hands a function its
 *   index second, and a number has no `holdStands`: the default is the label, which is what that caller asked before.
 * @returns red for a reason a hold does not explain
 */
export function isBrokenRed(pr: { labels?: any[]; statusCheckRollup?: any[]; }, options?: any): boolean {
  return brokenChecks(pr, options?.holdStands ? options : undefined).length > 0;
}

/**
 * The red checks that are a BREAKAGE. A held PR's own two jobs are the hold speaking, so they are left out; every other red on it is real, and
 * the hold does not hide it. Without a hold nothing is left out: `deliberateRefusals` failing on an unheld PR is #294's head-vs-tip race or
 * #549's `Closes` mismatch, and that is a broken PR. A deliberate red trains people to skip the section, so a hold's own two jobs are not counted as breakage.
 *
 * `holdStands` IS WHETHER THE HOLD STILL EXCUSES (#2996). Its default is the label alone, which is what every caller before #2996
 * got and what `org-retro.ts` and `queue-table.ts` still ask; `org-health.ts`'s reading passes `holdExcused`, so a hold whose
 * reason is gone stops hiding the red it caused.
 * @param pr the object with `labels`, `statusCheckRollup`
 * @param pr.labels the list
 * @param pr.statusCheckRollup the list
 * @param [options]
 * @param options.holdStands `holdStands` IS WHETHER THE HOLD STILL EXCUSES (#2996).
 */
export function brokenChecks(pr: { labels?: any[]; statusCheckRollup?: any[]; }, { holdStands = hasHolder }: { holdStands?: (pr: any) => boolean; } = {}) {
  const held = holdStands(pr);
  return redChecks(pr).filter((c) => !(held && HOLD_OWN_JOBS.includes(c.name)));
}

/**
 * PURE. Is this pull request's row WAITING on an open native `blockedBy` edge, at the head the wait was recorded at? `withWaitingEdges`
 * (`work-gate/pr-waits.ts`) stamps `waitingOn: { edges, head }` on a PR whose owning row has an open edge; this is the other half of
 * `isHeldRed`'s shape, a wait carried as DATA (`.claude/rules/waiting-conditions.md`) read as an answer the way a `hold:*` label is (#4606).
 *
 * THE EXEMPTION ENDS WITH EITHER KEY: the edge closes (`edges` is empty or the stamp is absent) or the head moves (a push is new work, and a
 * real defect on it must still reach its owner). A stamp with no head, or a PR with no head, excuses nothing: absent is not equal.
 * @param pr the pull request, with its wait stamp and its head
 * @param pr.headRefOid the head commit the PR is at
 * @param pr.waitingOn the wait stamp, if the row is waiting
 * @param pr.waitingOn.edges the open edges the wait is on
 * @param pr.waitingOn.head the head the wait was recorded at
 */
export function isWaitingRed(pr: { headRefOid?: string; waitingOn?: { edges?: number[]; head?: string; }; }): boolean {
  const { edges, head } = pr.waitingOn ?? {};
  return Array.isArray(edges) && edges.length > 0 && typeof head === "string" && head !== "" && head === pr.headRefOid;
}

/**
 * @param pr @returns {string[]} the `hold:<session>` labels, whole
 * @param pr.labels the list
 */
export function holdsOn(pr: { labels?: any[]; }): string[] {
  return holdersOf(labelNames(pr));
}

/**
 * THE PR AS IT WOULD STAND WITH ITS HOLD LIFTED: no `hold:*` label and without the hold's own two jobs, which are red only because of the label. For a
 * hold that no longer excuses (#2996), so "could this merge" is asked of the PR a person would find once they removed it.
 * @param pr the pull request, with its labels and checks
 * @param pr.labels the labels on it
 * @param pr.statusCheckRollup the checks on its head
 */
export function withoutHold(pr: { labels?: any[]; statusCheckRollup?: any[]; }) {
  return { ...pr,
    labels: (pr.labels ?? []).filter((label: any) => holdersOf([String(label?.name ?? label)]).length === 0),
    statusCheckRollup: newestPerName(pr.statusCheckRollup ?? []).filter((c: any) => !HOLD_OWN_JOBS.includes(nameOf(c))) };
}
