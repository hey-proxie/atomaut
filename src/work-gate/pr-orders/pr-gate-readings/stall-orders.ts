/**
 * The orders a stalled or conflicted pull request gets: one order per stalled pull request addressed to its owner, and the rebase order for
 * a conflict, which is the same text whether the pull request is green or not.
 */
import { subjectMention, subjectRef } from "../../../review/review-attribution.ts";
import { sessionOf } from "../../vocabulary.ts";
import type { ConflictPromptInput, ConflictWords, StallOrder } from "./stall-orders.types.ts";

/**
 * #2209: ONE ORDER PER CONFLICTED PULL REQUEST, ADDRESSED TO ITS AUTHOR -- and never to `product-manager`
 * when the pull request names one.
 *
 * THE FIX FOR THIS BLIND SPOT IS NOT AN EXCLUSION. Removing a `DIRTY` pull request from
 * `greenUnheldPrNumbers` and reporting it nowhere is strictly worse than the state the row found, where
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
export function mergeConflictOrders(conflicted: any[]): StallOrder[] {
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
function conflictOrder(pr: any, { session, standing, ownership }: ConflictWords) {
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

function conflictPrompt({ pr, head8, standing, ownership }: ConflictPromptInput): string {
  return `${subjectMention(pr)} at \`${head8}\` ${standing}, and it `
    + "CONFLICTS with `main`: GitHub reports it cannot merge as it stands, whatever its review "
    + "decision or arming.\n"
    + `${ownership} `
    + "Merge or rebase `main` into the branch, resolve the conflicts, re-run the gate and push.\n"
    + "DO NOT ARM IT: `gh pr merge --auto` exits non-zero for an unmergeable pull request, so "
    + "`arm-pr.ts` cannot succeed here. Until this is resolved it is also holding every Ready row "
    + "that shares a file with it (B4) -- #2203 held six.";
}
