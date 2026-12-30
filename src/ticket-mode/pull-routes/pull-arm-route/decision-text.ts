// @ts-check
/** The words of the person's decision, recorded in the ticket's Decisions before anything acts. */

import { isPending,isRed } from "../../../mcp/check-state.ts";
import type { StackMergeFacts } from "../../../plugins/contracts/code-host/merge-queue.types.ts";
import type { PullRecord } from "../../../plugins/contracts/code-host-pull-record.types.ts";
import { names,short } from "./answer-words.ts";
import type { DecisionOptions } from "./decision-text.types.ts";
import { BOARD_HOLD_LABEL } from "./hand-hold.ts";

/** The decision recorded before a hand hold ends on a head of `record` that is not approved, because `waitsFor`. PURE. */
export function waitingDecisionText(record: PullRecord, waitsFor: string): string {
  return `End the hold disarm placed on ${record.url} at ${short(record.head)}: it is not approved, because ${waitsFor}. The arm bot (auto-arm.yml) is not asked now; it arms it once it is approved and green.`;
}

/** The decision recorded before the arm bot is asked: what was checked of `record` at its head, how it is approved (`approval`), whether a hand hold ends with it (`endsHandHold`), and what the arm bot is asked to do given `facts`. PURE. */
export function decisionText(record: PullRecord, facts: StackMergeFacts, { approval, endsHandHold }: DecisionOptions): string {
  const approved = approval.at === "head" ? "at its head" : `at an equal patch, approved at ${short(approval.commit)}`;
  const asked = facts.stacked ? "merge it with the stack merge" : "arm it with auto-merge";
  const holds = endsHandHold ? `no hold: label but the ${BOARD_HOLD_LABEL} disarm placed, which is lifted` : "no hold: label";
  return `Arm ${record.url} at ${short(record.head)}: approved (${approved}), ${checksWords(record)}, ${holds}. The arm bot (auto-arm.yml) is asked to ${asked}; atomaut never merges it.`;
}

/** What the decision says of the required checks of `record`: all green, or those that are not under the hand hold. PURE. */
function checksWords(record: PullRecord): string {
  const required = record.checks.filter((check) => check.required);
  const unmet = required.filter((check) => isRed(check) || isPending(check));
  return unmet.length === 0 ? `required checks green (${names(required)})` : `required checks not green under the hold disarm placed (${names(unmet)})`;
}
