// @ts-check
/** Every condition an arm needs, each unmet one named in one refusal. Nothing is written. */

import { workflowRunIdOf } from "../../../ci/newest-check-run.ts";
import { holdersOf } from "../../../holds/hold-label.ts";
import { isPending,isRed } from "../../../mcp/check-state.ts";
import type { StackMergeFacts } from "../../../plugins/contracts/code-host/merge-queue.types.ts";
import type { PullRecord } from "../../../plugins/contracts/code-host-pull-record.types.ts";
import { HOLD_OWN_JOBS } from "../../../pulls/pr-state/red-pr.ts";
import { REFUSAL_JOB } from "../../pool-reviewers/held-review-checks.ts";
import type { PullRef } from "../index.types.ts";
import type { ArmingHost, ConditionsWaiting, HandHeld } from "../pull-arm-route.types.ts";
import { names,NOTHING_DONE } from "./answer-words.ts";
import { approvalOf } from "./approval.ts";
import { answersReason } from "./ask-hold.ts";
import type { ConditionsInput, ConditionsMet, ConditionsRefused } from "./conditions.types.ts";
import { BOARD_HOLD_LABEL,otherHolderOf } from "./hand-hold.ts";

/**
 * Every condition the arm of `pull` needs, read through `codeHost` with its `record`, the hand hold `byHand` and why an ask holds it (`asked`), if either does: the stack facts and how the head is approved when all are met; else the refusal, which names every one that is not (409), or a stack read the host
 * could not make (503). Under a hand hold a head that is not approved is not refused for that, for its checks or for what else holds it: why it waits is answered instead. Nothing is written.
 */
export async function conditionsOf(codeHost: ArmingHost, pull: PullRef, { record, byHand, asked }: ConditionsInput): Promise<ConditionsMet | ConditionsWaiting | ConditionsRefused> {
  const facts = await codeHost.stackMergeFactsOf(pull.url);
  if (facts === null) return { status: 503, error: `could not read whether ${pull.short} is stacked: ${NOTHING_DONE}` };
  const approval = await approvalOf(codeHost, record);
  if (byHand !== null && "reason" in approval) return waitingConditions(pull, [openReason(record), baseReason(facts), labelsReason(record), answersReason(byHand)], { byHand, asked, waitsFor: approval.reason });
  const checks = byHand !== null && isKeptByHoldAlone(record) ? [] : checksReasons(record);
  const reasons = present([openReason(record), baseReason(facts), "reason" in approval ? approval.reason : null, ...checks, holdReason(record, byHand, pull.url), asked]);
  if (reasons.length > 0 || "reason" in approval) return notArmed(pull, reasons);
  return { facts, approval };
}

/** The reasons among `candidates`. PURE. */
export const present = (candidates: readonly (string | null)[]): string[] => candidates.filter((reason): reason is string => reason !== null);

/** The 409 that names every one of `reasons` `pull` is not armed for. PURE. */
const notArmed = (pull: PullRef, reasons: readonly string[]): ConditionsRefused => ({ status: 409, error: `refused: ${pull.short} is not armed, because ${reasons.join("; ")}: ${NOTHING_DONE}` });

/** `waiting`, the conditions of a hand hold that ends before the head of `pull` is approved, unless one of `refusing` is a reason. PURE. */
function waitingConditions(pull: PullRef, refusing: readonly (string | null)[], waiting: ConditionsWaiting): ConditionsWaiting | ConditionsRefused {
  const reasons = present(refusing);
  return reasons.length > 0 ? notArmed(pull, reasons) : waiting;
}

/**
 * Whether the hold may be all that keeps the required checks of `record` from green: `deliberateRefusals`, which waits while it is on and then fails, is red or pending, each required check that is red or pending is a job of the hold's
 * (`HOLD_OWN_JOBS`), and no other check of their workflow runs is, since `gate` is red for any job it needs, required or not. No log is read.
 */
function isKeptByHoldAlone(record: PullRecord): boolean {
  const unmet = record.checks.filter((check) => isRed(check) || isPending(check));
  if (unmet.every(({ name }) => name !== REFUSAL_JOB) || record.checks.every((check) => !check.required)) return false;
  const holdRuns = new Set<number | null>(record.checks.filter(({ name }) => HOLD_OWN_JOBS.includes(name)).map(workflowRunIdOf).filter((run) => run !== null));
  return unmet.every((check) => HOLD_OWN_JOBS.includes(check.name) || (!check.required && !holdRuns.has(workflowRunIdOf(check))));
}

/** Why a `hold:` label cannot be ruled out on `record`: the host did not report its labels in full (a plugin of contract 4.5, or a list cut short). Null when it did. PURE. */
const labelsReason = (record: PullRecord): string | null =>
  (record.labels === undefined ? "this instance's code host does not report the pull request's labels in full (code host contract 4.6), so a hold cannot be ruled out" : null);

/** Why the pull request `record` reads is not open, or null when it is. PURE. */
const openReason = (record: PullRecord): string | null => (record.state === "open" ? null : `it is ${record.state}`);

/** Why the pull request `facts` describe is not into the default branch, which is all the arm bot arms, or null when it is. PURE. */
const baseReason = (facts: StackMergeFacts): string | null =>
  (facts.base === facts.defaultBranch ? null : `its base is ${facts.base}, not ${facts.defaultBranch}: the arm bot arms only a pull request into the default branch`);

/** Why the required checks of `record` are not green: none reported, some red, some pending. Empty when every required check passed. PURE. */
function checksReasons(record: PullRecord): string[] {
  const required = record.checks.filter((check) => check.required);
  if (required.length === 0) return ["the host reports no required check at its head"];
  const red = required.filter(isRed);
  const pending = required.filter(isPending);
  return [...(red.length === 0 ? [] : [`required checks red: ${names(red)}`]), ...(pending.length === 0 ? [] : [`required checks pending: ${names(pending)}`])];
}

/**
 * Why a hold on the pull request at `url` that `record` reads cannot be ruled out: a `hold:` label, named, or labels the host did not report in full (a plugin of contract 4.5, or a list cut short). `hold:board` of a hand hold (`byHand`) is
 * none, unless something else wants it too, which is named. Null when nothing holds it.
 */
export function holdReason(record: PullRecord, byHand: HandHeld | null, url: string): string | null {
  if (record.labels === undefined) return labelsReason(record);
  const other = byHand === null ? null : otherHolderOf(byHand, { url, head: record.head });
  const holds = holdersOf([...record.labels]).filter((label) => byHand === null || other !== null || label !== BOARD_HOLD_LABEL);
  const named = holds.length === 0 ? null : `it is held by ${holds.join(", ")}`;
  if (other === null) return named;
  return `${named ?? `it is held by ${BOARD_HOLD_LABEL}`} (${other})`;
}
