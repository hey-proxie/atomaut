// @ts-check
/** One look at a pull request, taken alone, and the word of whether its reviewer could be checked. */
import type { PoolContext } from "../../pool/pool-context.types.ts";
import { readAnswered, readMissed } from "../../repeated-reads/board-reads.ts";
import { oneLookAtATime } from "../rereview-starts/look-guard.ts";
import { lookAt } from "../reviewer-look.ts";
import type { PullLook, PullReading, ReviewerLookNote } from "./pull-look.types.ts";

/**
 * One open pull request at its current head, as the pool looks at it (A11-119): a posted verdict is remembered, a reviewer that ended without one is looked
 * at (`unpostedVerdict`), a head whose checks have settled green gets its reviewer once (`startFor`), and a posted verdict closes its reviewer. What it
 * read is kept for the board (`pullReads`). Returns the state read and the verdict not posted, or null when GitHub did not say, which the caller says.
 * A wait to fit the host is dropped as the look begins, and whatever still wants a reviewer asks again in it (HEY-143). A head is started once (`reviewerStarted`, recorded before the start), and never when a review is already posted on it.
 * @param look the pool, the reviewer port it starts the reviewer with, the pull request's address, and the state the last look read
 * @param look.ctx the pool
 * @param look.reviewer the reviewer port it starts the reviewer with
 * @param look.url the pull request's address
 * @param look.given the state the last look read (`state`), and whether its start may be early (`early`)
 */
export function reviewPull(look: Readonly<PullLook>): Promise<Readonly<PullReading> | null> {
  const { ctx: context, reviewer, url, given = {} } = look;
  return oneLookAtATime(context, url, (waited) => lookAt({ ctx: context, reviewer, url, given: waited ? { ...given, state: undefined } : given }));
}

/** Tells the rule of repeated reads of `context` whether the reviewer of the pull request at `url` was checked (`isChecked`); `nextLook` is what asks again. */
export function noteReviewerLook(context: PoolContext, url: string, { isChecked, nextLook }: ReviewerLookNote): void {
  const key = `review ${url}`;
  if (isChecked) return readAnswered(context, key);
  readMissed(context, { key, service: "github", words: `${url}: its reviewer could not be checked, the next ${nextLook} asks again`, undone: "reviewers are not checked" });
}
