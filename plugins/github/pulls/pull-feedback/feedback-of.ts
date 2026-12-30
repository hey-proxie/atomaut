import type { PullFeedback } from "../../../../src/plugins/contracts/code-host.ts";
import { cancelledChecks, cancelledRequired, checksFrom, failingChecks, pendingRequired, runningChecks, time } from "../pull-check-reading.ts";
import type { PullNode } from "../pull-snapshot.types.ts";
import { requiredNamesOf, rollupOf } from "../pull-snapshot/required-checks.ts";
import { activityOf } from "./activity.ts";
import type { FeedbackWithoutFiles } from "./feedback-of.types.ts";
import { othersOf } from "./other-authors.ts";
import { queueFeedback } from "./queue.ts";
import type { CheckRollup, FeedbackAsk, Reading } from "./reading.types.ts";
import { reviewOf } from "./verdicts.ts";

/**
 * The feedback in one pull request as the query returns it, its files aside. Throws on an answer of another shape, which the caller reads as no reading.
 * The head is the branch's own, since the commits connection can lag the ref by a few seconds after a push. A rollup cut at 100 may hide a red or running required run, so nothing is said to be only cancelled then.
 * The `armed` field is left out when the answer carries no `autoMergeRequest`, which means the host did not say; a pull request with auto-merge off has it as null.
 * @param pr the pull request's node as the query returns it
 * @param ask what is asked: the account whose own feedback is left out, the accounts left out too, and the policy
 * @param flowRequires the checks the repository's flow requires where GitHub names none
 */
export function feedbackOf(pr: PullNode, ask: FeedbackAsk, flowRequires: readonly string[]): FeedbackWithoutFiles {
  const { checks: answered, cut: rollupCut } = rollupOf(pr) as CheckRollup;
  const contexts = checksFrom(answered);
  const red = failingChecks(contexts, ask.policy, flowRequires);
  const reading: Reading = { pr, ask, others: othersOf(ask), head: typeof pr.headRefOid === "string" ? pr.headRefOid : null, contexts, rollupCut, red, flowRequires };
  return { ...activityOf(reading), ...pullStateOf(reading), ...reviewOf(reading), ...waitOf(reading) };
}

function pullStateOf(reading: Reading): Pick<PullFeedback, "conflicting" | "behind" | "blocked" | "cancelledRequired" | "armed" | "mergeable"> {
  const { pr } = reading;
  return {
    conflicting: pr.mergeable === "CONFLICTING" || pr.mergeStateStatus === "DIRTY",
    behind: pr.mergeStateStatus === "BEHIND",
    blocked: pr.mergeStateStatus === "BLOCKED",
    cancelledRequired: reading.rollupCut ? [] : cancelledRequired(reading.contexts),
    ...(pr.autoMergeRequest !== undefined && { armed: pr.autoMergeRequest !== null }),
    mergeable: pr.mergeable === "MERGEABLE",
  };
}

function waitOf(reading: Reading): Pick<PullFeedback, "pendingRequired" | "running" | "cancelled" | "body" | "queue"> {
  const { pr, contexts, ask, flowRequires } = reading;
  return {
    pendingRequired: pendingRequired(contexts, ask.policy, { flowRequires, red: new Set(reading.red.map(({ name }) => name)) }),
    running: runningChecks(contexts, new Set([...requiredNamesOf(pr.baseRef), ...flowRequires])),
    cancelled: cancelledChecks(contexts, ask.policy),
    body: typeof pr.body === "string" ? pr.body : "",
    ...(pr.lastEditedAt !== undefined && { bodyEditedAt: time(pr.lastEditedAt) ?? "never" }),
    ...(pr.isCrossRepository === true && { fromFork: true }),
    ...queueFeedback(pr),
  };
}
