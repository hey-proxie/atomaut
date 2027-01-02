import type { PoolContext } from "../pool/pool-context.types.ts";
import { splitHeadKey } from "../reviewer-port/reviewer-port.ts";
import { CLAIM_PROBLEM } from "./reviewer-look/pull-read.ts";
import { showStartRefusals } from "./reviewer-look/refusal-card.ts";
import { forgetStandingRefusals } from "./reviewer-look/standing-refusal.ts";
import { reviewLabel } from "./reviewer-start-attempts/fit-wait.ts";
import { rememberReviewers } from "./reviewer-start-attempts/memory-file.ts";

/**
 * Forgets what the pool `ctx` showed for pull requests no longer on the list `listed`: their reads, review waits, closed refusals and green sightings.
 * @param context The pool context.
 */
export function forgetUnlistedReads(context: PoolContext, listed: Set<string>): void {
  const { pullReads } = context;
  for (const url of pullReads.keys()) if (!listed.has(url)) pullReads.delete(url);
  forgetReviewWaits(context, listed);
  forgetClosedRefusals(context, listed);
  for (const url of forgetStandingRefusals(context, listed)) showStartRefusals(context, url);
  for (const key of context.greenSeen.keys()) if (!listed.has(splitHeadKey(key).url)) context.greenSeen.delete(key);
}

/** Forgets in `fit` the waits of the reviewers of pull requests that are no longer `open` (HEY-143), which are looked at no more. */
function forgetReviewWaits({ fit }: PoolContext, open: ReadonlySet<string>): void {
  const wanted = new Set([...open].map(reviewLabel));
  for (const label of fit.waits.keys()) if (label.startsWith(reviewLabel("")) && !wanted.has(label)) fit.waits.delete(label);
}

/**
 * Forgets the claim problems no pull request has any more, so one that comes back is said again (A11-172).
 * @param context the pool
 */
export function forgetMendedClaimProblems(context: PoolContext): void {
  const standing = new Set(context.pullReads.values().map(({ unclaimed }) => (unclaimed === undefined ? undefined : `${CLAIM_PROBLEM}${unclaimed.reason}`)).filter((key) => key !== undefined));
  for (const key of context.refusedHeads) if (key.startsWith(CLAIM_PROBLEM) && !standing.has(key)) context.refusedHeads.delete(key);
}

/**
 * Forgets the refusals of pull requests that are no longer open (A11-241), so a merged or closed pull request does not keep a run at Needs you, or `atomaut doctor` failing.
 * @param context the pool
 * @param open the `url`s of the pull requests still open
 */
function forgetClosedRefusals(context: PoolContext, open: ReadonlySet<string>): void {
  const { refusals } = context.reviewerMemory;
  const gone = refusals.keys().filter((key) => !open.has(splitHeadKey(key).url)).toArray();
  if (gone.length === 0) return;
  const closed = new Set(gone.map((key) => splitHeadKey(key).url));
  for (const key of gone) refusals.delete(key);
  rememberReviewers(context);
  for (const url of closed) showStartRefusals(context, url);
}
