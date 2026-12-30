// @ts-check
/**
 * The block a verdict may have been refused over, and whether a refused verdict over it is one the board records.
 */

import type { Verdict } from "../../../../review/review-verdict.types.ts";
import type { Entry } from "../../../queue/queue-entries-and-outcomes.ts";
import type { ReviewState } from "../../../reviewer-port/reviewer-port.ts";
import { earlierBlock, standingBlock } from "../../../reviewer-port/reviewer-port.ts";
import type { RefusedBlock } from "../pool-standoff.types.ts";
import type { RefusedBlockGiven } from "./refused-block.types.ts";

/**
 * The block a verdict of the head of `state`, the pull request at `url`, may have been refused over, once the `reviewer` of the pool `context` has ended or is gone; null when there is none to record. A block posted at the head needs a re-review of it
 * (`reviewerRereviewed`). One at an earlier commit, among `reviews`, needs none: a head rebased with an equal patch keeps the block there, and its first reviewer was already refused (HEY-250). That one is not asked for again once the look says it was
 * recorded (`refusedOver`), which also stops the retry of the refused verdict and lets an answer summon a re-review.
 * @param deps the pool and the reviewer
 * @param deps.context the pool
 * @param deps.reviewer the reviewer of the head
 * @param url the pull request's address
 * @param state the review state of the head
 * @param state.head the commit the review is of
 * @param state.reviews the reviews of the pull request
 */
export async function refusedBlockOf({ context, reviewer }: RefusedBlockGiven, url: string, { head, reviews }: ReviewState): Promise<RefusedBlock | null> {
  const key = `${url}@${head}`;
  const posted = standingBlock(reviews, head);
  const block = posted ?? earlierBlock(reviews, head);
  const look = context.reviewerMemory.looks.get(key);
  if (look === undefined || block === null) return null;
  const owed = posted === null ? look.refusedOver === undefined : context.reviewerRereviewed.has(key);
  if (!owed || await reviewer.settled({ pr: url, head }) === "working") return null;
  return { at: block.at, ...(posted === null && { over: block.commit }) };
}

/**
 * Whether the refused `verdict` is one the board records over `block`: over a block at an earlier commit only a `not-convinced` one, and only once the run `held`, which holds the pull request, has finished, since a stand-off opens on a finished run alone and no
 * other path would find the block at this head later (HEY-250). PURE.
 */
export const isRecordedNow = (block: RefusedBlock, verdict: Verdict, held: Entry | undefined): boolean => block.over === undefined || (verdict === "not-convinced" && (held === undefined || held.phase === "finished"));
