/**
 * The orders a stalled or conflicted pull request gets: one order per stalled pull request addressed to its owner, and the rebase order for
 * a conflict, which is the same text whether the pull request is green or not.
 */
import { newestPerName } from "../../../ci/newest-check-run.ts";
import { subjectMention, subjectRef } from "../../../review/review-attribution.ts";
import { sessionOf } from "../../vocabulary.ts";
import { CAUSE_OF_STALL, STALL_REASON, stallReasonOf } from "./stall-reasons.ts";
import { hungCheckOf, settledChecksOf } from "./pr-check-readings.ts";
import { ownerOfPr, ownershipOf, type PrOwner } from "./pr-owner-ladder.ts";

/**
 * #2209: ONE ORDER PER CONFLICTED PULL REQUEST, ADDRESSED TO ITS AUTHOR -- and never to `product-manager`
 * when the pull request names one.
 *
 * THE FIX FOR THIS BLIND SPOT IS NOT AN EXCLUSION. Removing a `DIRTY` pull request from
 * `shouldBeMerging` and reporting it nowhere is strictly worse than the state the row found, where
 * `pr-green-unarmed` at least reached somebody, wrongly. A conflict is CODE WORK -- a rebase, with
 * judgment about which side of each hunk wins -- so it belongs to the session on the PR's `session:`
 * label, exactly as `failingChecksOrder` and `notConvincedOrder` route theirs. With no label it falls back
 * to `product-manager`, the queue's first reader, who can find out whose it is.
 *
 * PER PULL REQUEST AND NOT ONE ORDER FOR THE SET, unlike `greenUnarmedOrders`: a credential outage strands
 * every open PR at once and one order shows the shape, but a conflict is one author's one branch, and a set
 * order would wake somebody about work that is not theirs. The `causeKey` carries the head, so a push that
 * did not clear the conflict is a new question and a push that did leaves the set.
 *
 * `arm-pr.ts` IS NOT OFFERED and the prompt says so: `auto-arm-sweep.ts` records that `gh pr merge
 * --auto` "exits non-zero for a merged PR, an unmergeable one and a network fault alike", so the remedy
 * `pr-green-unarmed` hands over cannot succeed on this state.
 *
 * @param conflicted from `conflictedPrs`
 */
export function mergeConflictOrders(conflicted: any[]): {
    session: string; cause: string; subject: string; discriminator: string;
    prompt: string; causeKey: string;
}[] {
  return conflicted.map((pr) => greenConflictOrderOf(pr));
}

function greenConflictOrderOf(pr: any) {
  const owner = sessionOf(pr);
  return conflictOrder(pr, {
    session: owner ?? "product-manager",
    standing: "is green on every required check and NOT held",
    ownership: owner ? "It carries your session label, so the rebase is yours." : "It names no session, so find whose it is.",
  });
}

/**
 * One `pr-merge-conflict` order. THE WORDS THAT DIFFER BETWEEN THE TWO CALLERS ARE ARGUMENTS and the rest is one
 * text, so the rebase advice and the `arm-pr.ts` warning cannot drift between the green-only order and the
 * total one (#2968).
 *
 * @param pr the conflicting pull request
 * @param says the words that differ between the two callers
 * @param says.session the session the order is addressed to
 * @param says.standing what the pull request IS besides conflicting
 * @param says.ownership whose the rebase is
 */
function conflictOrder(pr: any, { session, standing, ownership }: { session: string; standing: string; ownership: string; }) {
  const head8 = String(pr.headRefOid ?? "").slice(0, 8) || "no-head";
  const ref = `pr-${subjectRef(pr.repoKey, pr.number)}`;
  return {
    session,
    cause: "pr-merge-conflict",
    subject: ref,
    discriminator: head8,
    prompt: conflictPrompt({ pr, head8, standing, ownership }),
    causeKey: `${session}/pr-merge-conflict/${ref}/${head8}`,
  };
}

function conflictPrompt({ pr, head8, standing, ownership }: { pr: any; head8: string; standing: string; ownership: string; }): string {
  return `${subjectMention(pr)} at \`${head8}\` ${standing}, and it `
    + "CONFLICTS with `main`: GitHub reports it cannot merge as it stands, whatever its review "
    + "decision or arming.\n"
    + `${ownership} `
    + "Merge or rebase `main` into the branch, resolve the conflicts, re-run the gate and push.\n"
    + "DO NOT ARM IT: `gh pr merge --auto` exits non-zero for an unmergeable pull request, so "
    + "`arm-pr.ts` cannot succeed here. Until this is resolved it is also holding every Ready row "
    + "that shares a file with it (B4) -- #2203 held six.";
}

/** What each non-conflict stall means, in the one sentence an owner needs. */
const REASON_SENTENCE = Object.freeze({
  [STALL_REASON.RED]: "a required check has settled RED on its head and nothing is fixing it.",
  [STALL_REASON.AWAITING_REVIEW]: "it is green and ready, and GitHub's `reviewDecision` is holding it for a review nobody has posted or a refusal nothing has answered.",
  [STALL_REASON.AWAITING_AUTHOR_DRAFT]: "it is green and still a DRAFT, so it can merge only after its author marks it ready.",
  [STALL_REASON.UNARMED]: "it is green, ready and NOT held, and nothing has armed it.",
});

/**
 * PURE. #2968: the orders for every stalled pull request among `prs`, ascending by number. `reasons` narrows which
 * stall reasons are SENT (`STALL_REASONS_WITHOUT_A_CAUSE` is what `decide` passes); the default is all of them.
 * @param prs the pull requests to classify
 * @param options the narrowing of the stall reasons and the clock
 * @param options.required the required check names, or null when unread
 * @param options.reasons the stall reasons to send, or null for all of them
 * @param options.nowMs the clock a check's age is measured against
 */
export function stalledPrOrders(prs: any[], { required = null, reasons = null, nowMs = Date.now() }: { required?: string[] | null; reasons?: readonly string[] | null; nowMs?: number; } = {}) {
  return (prs ?? [])
    .filter((pr) => pr && Number.isFinite(Number(pr.number)))
    .filter((pr) => reasons === null || reasons.includes(stallReasonOf(pr, required, nowMs)))
    .sort((a, b) => Number(a.number) - Number(b.number))
    .map((pr) => stallOrderOf(pr, required, nowMs))
    .filter((order) => order !== null);
}

/**
 * PURE. #2968: ONE ORDER FOR A STALLED PULL REQUEST, ADDRESSED TO `ownerOfPr(pr).session` -- never `product-manager`, and
 * `null` for `progressing` and `held-on-purpose`, which are not stalls.
 *
 * `conflicted` KEEPS #2209's text and its key (`<owner>/pr-merge-conflict/pr-<n>/<head8>`), so an order already
 * delivered is not sent twice; what changes is the POPULATION (a draft, and a pull request with no checks, now reach
 * their owner) and the unlabelled fallback (`ownerOfPr`'s `ceo`, not `product-manager`, #2941). The other reasons are
 * keyed on the reason and never the head: a push that did not clear a stall must not re-wake the owner.
 *
 * `hung-check` (#3120) is keyed on the check's `startedAt`, like an ejection on `removedAt`: a re-run keeps the head and is a new start,
 * so the same head hanging twice is two orders, and the same hang on a later tick is one. An ejection is keyed on when it happened: a push that fails the queue again wakes the owner again, and one unanswered ejection stays one order.
 * @param pr the pull request the order is about
 * @param required the required check names, or null when unread
 * @param nowMs the clock a hung check's age is measured against
 */
export function stallOrderOf(pr: any, required: string[] | null = null, nowMs: number = Date.now()): { session: string; cause: string; subject: string; discriminator: string; prompt: string; causeKey: string; } | null {
  const reason = stallReasonOf(pr, required, nowMs);
  const cause = (CAUSE_OF_STALL as Record<string, string>)[reason];
  if (!cause) return null;
  const owner = ownerOfPr(pr);
  if (reason === STALL_REASON.CONFLICTED) return conflictedStallOrder(pr, required, owner);
  const hung = reason === STALL_REASON.HUNG_CHECK ? hungCheckOf(pr, required, nowMs) : null;
  return stallSentenceOrder(pr, { reason, cause, owner, hung });
}

function conflictedStallOrder(pr: any, required: string[] | null, owner: PrOwner) {
  return conflictOrder(pr, { session: owner.session, standing: standingOf(pr, required), ownership: ownershipOf(pr, owner.source, "rebase") });
}

function stallSentenceOrder(pr: any, { reason, cause, owner, hung }: { reason: string; cause: string; owner: PrOwner; hung: { name: string; startedAt: string; runningMinutes: number; detailsUrl: string | null; } | null; }) {
  const ref = `pr-${subjectRef(pr.repoKey, pr.number)}`;
  const sentence = hung ? hungSentence(hung) : reason === STALL_REASON.EJECTED ? ejectedSentence(pr.ejection) : (REASON_SENTENCE as Record<string, string>)[reason];
  return {
    session: owner.session,
    cause,
    subject: ref,
    discriminator: reason,
    prompt: `${subjectMention(pr)} is STALLED: ${sentence} ${ownershipOf(pr, owner.source, "fix")}`,
    causeKey: `${owner.session}/${cause}/${ref}/${reason}${reason === STALL_REASON.EJECTED ? `/${pr.ejection?.removedAt ?? ""}` : ""}${hung ? `/${hung.startedAt}` : ""}`,
  };
}

/**
 * The clause after "and it" in a `conflicted` order: what the pull request is besides conflicting, from the facts that
 * DISTINGUISH the states #2950 fell between. Never claims a check state the payload did not carry.
 * @param pr the pull request whose standing is read
 * @param required the required check names, or null when unread
 */
function standingOf(pr: any, required: string[] | null) {
  const settled = settledChecksOf(pr, required);
  const checks = settled === true ? "green on every required check"
    : settled === false ? "red on a required check"
      : newestPerName(pr?.statusCheckRollup ?? []).length === 0
        ? "carrying NO CHECKS (a branch that conflicts with `main` gets no `pull_request` run, so none will start until it is rebased)"
        : "still running its checks";
  return `is ${pr?.isDraft === true ? "a DRAFT, " : ""}${checks} and NOT held`;
}

/**
 * #3019: THE WORDS OF AN `ejected` ORDER. It says what the queue did, names the run and the subtests it failed, and says
 * in words that re-arming without a push fails the same way -- because the order it replaces told `product-manager` to
 * do exactly that. A run or a subtest list the read could not get is SAID to be unread, never left out and never guessed.
 * @param ejection what the queue recorded for the pull request, or undefined when nothing was read
 */
function ejectedSentence(ejection: { removedAt?: string | null; runId?: number | null; failingTests?: string[] | null; } | undefined) {
  const run = ejection?.runId ? `run ${ejection.runId}` : "its `merge_group` run (the run id could NOT be read)";
  const tests = ejection?.failingTests?.length
    ? ` Failing subtests: ${ejection.failingTests.join("; ")}.` : " The failing subtests could NOT be read from the log.";
  return `it was ARMED (auto-arm worked) and the merge queue then EJECTED it${ejection?.removedAt ? ` at ${ejection.removedAt}` : ""} with `
    + `reason \`failed_checks\`: the \`merge_group\` run of \`gate\` was red -- ${run}.${tests} It was green on its own head, so the `
    + "red is the queue's merge with `main`, not your last push. RE-ARMING IT WITHOUT A PUSH WILL FAIL THE SAME WAY, and a failing entry "
    + "makes the entries behind it rebuild: fix what that run names, push, and auto-arm re-enters it.";
}

/**
 * #3120: THE WORDS OF A `hung-check` ORDER. It names the check, how long it has run and which run it is, so the engineer it wakes can
 * open the run without reading anything else. A run the rollup carried no link for is SAID to be unfound, never guessed.
 * @param check the hung check
 * @param check.name the check's name
 * @param check.startedAt when the run started
 * @param check.runningMinutes how many minutes the run has been going
 * @param check.detailsUrl the run's link, or null when the rollup had none
 */
function hungSentence({ name, startedAt, runningMinutes, detailsUrl }: { name: string; startedAt: string; runningMinutes: number; detailsUrl: string | null; }) {
  const run = detailsUrl ? `the run is ${detailsUrl}` : "the run link was NOT in the check rollup, so find it under the pull request's Checks tab";
  return `its required check \`${name}\` has been running for ${runningMinutes} minutes (started ${startedAt}) and has not finished, `
    + `so the pull request is neither green nor red and nothing will say so; ${run}. Open it, find the step that does not return, and `
    + "CANCEL AND RE-RUN it if it is stuck, or fix what hangs it. A re-run is a new start: if it hangs again you are told again.";
}
