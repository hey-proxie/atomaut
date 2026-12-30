// @ts-check
/**
 * What the reviewer's judgement of a pull request's checks says, in words (HEY-329). `review`'s refusal and `pr`'s `review gate:` line both take them from here, so the two tools never tell of one reading differently. PURE.
 *
 * It imports no module of the reviewer's gate, which a board with no reviewer does not load. Which check is red is `red-pr.ts`'s to say.
 *
 * @module
 */
import { newestPerName, withoutSupersededRuns } from "../../ci/newest-check-run.ts";
import type { RollupEntry } from "../../ci/newest-check-run.types.ts";
import type { ReviewState } from "../../plugins/contracts/code-host/review.types.ts";
import { brokenChecks } from "../../pulls/pr-state/red-pr.ts";
import type { CheckVerdict, NamedCheck, Unsettled } from "./check-verdict.types.ts";

const RUNNING: ReadonlySet<string> = new Set(["IN_PROGRESS", "QUEUED", "PENDING", "EXPECTED"]);

/** The line `pr` shows after `review gate:` for `state`. */
export function reviewGateWords(state: ReviewState): string {
  const verdict = checkVerdict(state);
  return verdict.green ? "required checks settled green" : `not settled green (${verdict.reason})`;
}

/** The verdict on `state`'s checks: green when the code host judged them settled, else the reason: its list is cut, a check is red or running, a required one has not reported, or none has. */
export function checkVerdict(state: ReviewState): CheckVerdict {
  if (state.settled) return { green: true };
  const cut = state.view.checksCut;
  return { green: false, reason: typeof cut === "string" ? cut : unsettledReason(state) };
}

/** Why the checks of `state`, whose list is whole, are not settled green: the red, cancelled, running and unreported ones of those it waits on. */
function unsettledReason(state: ReviewState): string {
  const required: readonly string[] = Array.isArray(state.view.requiredChecks) ? state.view.requiredChecks : [];
  const checks = waitedOn(state, required);
  const named = (is: Unsettled): string[] => checks.filter((check) => unsettledAs(check) === is).map(({ name }) => name);
  const unreported = required.filter((name) => checks.every((check) => check.name !== name));
  const parts = [...told(named("red"), "red"), ...told(named("cancelled"), "cancelled"), ...told(named("running"), "running"), ...told(unreported, "not reported")];
  if (parts.length > 0) return parts.join("; ");
  return checks.length === 0 ? "no check has reported" : "the checks read do not settle it";
}

/** The newest run of each check of `state` that holds it: those `required` names, or, when it names none, every one but the unrequired red ones. */
function waitedOn(state: ReviewState, required: readonly string[]): NamedCheck[] {
  const excused = state.unrequiredRed ?? [];
  const isHeld = (name: string): boolean => (required.length === 0 ? !excused.includes(name) : required.includes(name));
  const checks = (Array.isArray(state.view.statusCheckRollup) ? state.view.statusCheckRollup : []).map(namedCheck);
  return (newestPerName(withoutSupersededRuns(checks)) as NamedCheck[]).filter(({ name }) => isHeld(name));
}

/** `check` of the rollup, a check run or a commit status, as one shape. */
function namedCheck(check: RollupEntry): NamedCheck & Record<string, unknown> {
  return { ...check, name: String(check.name ?? check.context ?? ""), conclusion: String(check.conclusion || check.state || "").toUpperCase(), status: String(check.status ?? "").toUpperCase() };
}

/** What `check` is doing that is no pass, or null. */
function unsettledAs(check: NamedCheck): Unsettled | null {
  if (RUNNING.has(check.status) || RUNNING.has(check.conclusion)) return "running";
  if (check.conclusion === "CANCELLED") return "cancelled";
  const isBroken = check.conclusion === "ERROR" || brokenChecks({ statusCheckRollup: [check] }, { holdStands: () => false }).length > 0;
  return isBroken ? "red" : null;
}

/** `gate is red`, `a, b are running`: the part of the reason for the checks `names`, which are all `is`, or none for no names. */
function told(names: readonly string[], is: Unsettled): string[] {
  if (names.length === 0) return [];
  const listed = names.join(", ");
  const isOne = names.length === 1;
  if (is === "not reported") return [`${listed} ${isOne ? "has" : "have"} not reported`];
  return [`${listed} ${isOne ? "is" : "are"} ${is}`];
}
