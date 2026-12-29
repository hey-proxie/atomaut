// @ts-check
/** Retires the reviewers of merged and closed pull requests, and forgets what is remembered of them. */
import { didSettleClosedReviewHold } from "../../merge-holds/review.ts";
import { reviewHeldPulls } from "../../merge-holds/review-told.ts";
import { untilStop } from "../../pool/board-stop.ts";
import type { PoolContext } from "../../pool/pool-context.types.ts";
import { log } from "../../pool/pool-state.ts";
import { readAnswered, readMissed } from "../../repeated-reads/board-reads.ts";
import { closeReviewer, retireReviewerAndScopes } from "../end-reviewer.ts";
import { rememberReviewers, rereviewKey } from "../reviewer-start-attempts/memory-file.ts";
import type { ClosingLook, RetireLook } from "./release.types.ts";

/**
 * The reviewers of pull requests that have merged or closed, and of the verdicts still awaiting a close, asked on the server's own sweep (every
 * `FEEDBACK_MS`), not on `watchFeedback`: a merged run leaves the watch, and a `ticket:review` reviewer has no run at all. Each pull request the pool
 * remembers, and each the session lists, has its state read: a merged or closed one is retired (its workspaces, then its checkout, then what is
 * remembered of it), while an open one is left, and one whose state cannot be read is asked again next sweep. A pull request whose head carries an approval is retired too, so what is remembered of it goes when it merges. What is remembered of a pull request is forgotten only once its workspaces and checkout are gone, so until then the next sweep retries it.
 * @param context the pool
 */
export async function releaseReviewers(context: PoolContext): Promise<void> {
  const { closing, reviewer, reviewerRereviewed, reviewerStarted } = context;
  if (reviewer === undefined) return;
  for (const [key, ref] of untilStop(closing.entries().toArray())) await closeAwaitingVerdict({ ctx: context, reviewer, key, ref });
  const pulls = new Set([...reviewerStarted, ...reviewerRereviewed, ...context.reviewerMemory.carried.keys()].map((key) => key.slice(0, key.lastIndexOf("@"))));
  for (const url of [...reviewHeldPulls(context.settings.stateDir), ...(await reviewer.listedPulls())]) pulls.add(url);
  for (const [key, { blocked }] of context.reviewerReposts) if (blocked?.misses !== undefined) pulls.add(key.slice(0, key.lastIndexOf("@")));
  for (const url of untilStop(pulls)) await retireIfClosed({ ctx: context, reviewer, url });
}

async function closeAwaitingVerdict({ ctx: context, reviewer, key, ref }: Readonly<ClosingLook>): Promise<void> {
  const { closing } = context;
  const answer = await closeReviewer(context, reviewer, ref);
  if ("refusal" in answer) log(answer.refusal);
  if ("refusal" in answer || answer.state !== "busy") closing.delete(key);
}

async function retireIfClosed({ ctx: context, reviewer, url }: Readonly<RetireLook>): Promise<void> {
  const state = await context.codeHost.readPullState(url);
  const read = `closing-state ${url}`;
  if (state === null) return readMissed(context, { key: read, service: "github", words: `${url}: its state could not be read, so its reviewer is kept; the next sweep asks again`, undone: "reviewers of merged or closed pull requests are kept" });
  readAnswered(context, read);
  if ((state === "OPEN") || !(await didSettleClosedReviewHold(context, url, state))) return;
  await retireReviewerOf({ ctx: context, reviewer, url });
}

async function retireReviewerOf({ ctx: context, reviewer, url }: Readonly<RetireLook>): Promise<void> {
  const answer = await retireReviewerAndScopes(context, reviewer, { pr: url });
  if ("refusal" in answer) {
    log(answer.refusal);
    return;
  }
  if (answer.report !== null) log(answer.report);
  forgetPull(context, url);
}

/**
 * Drops what the pool remembers of a pull request: its `url@head` keys (started, resumed, re-posts, re-reviewed, looks, carried approvals) and any verdict still awaiting its close.
 * @param context the pool
 * @param url the pull request's address
 */
export function forgetPull(context: PoolContext, url: string): void {
  const { closing, reviewerReposts, reviewerRereviewed, reviewerResumed, reviewerStarted } = context;
  const isOfPull = (key: string) => key.startsWith(`${url}@`);
  for (const key of [...reviewerStarted, ...reviewerResumed, ...reviewerReposts.keys(), ...reviewerRereviewed]) {
    if (isOfPull(key)) forgetHeadKey(context, key);
  }
  for (const key of closing.keys()) if (isOfPull(key)) closing.delete(key);
  for (const key of context.reviewerMemory.carried.keys()) if (isOfPull(key)) context.reviewerMemory.carried.delete(key);
  rememberReviewers(context);
}

function forgetHeadKey(context: PoolContext, key: string): void {
  const { reviewerDropped, reviewerReposts, reviewerRereviewed, reviewerResumed, reviewerStarted } = context;
  if (reviewerStarted.has(key)) reviewerDropped.add(key);
  if (reviewerRereviewed.has(key)) reviewerDropped.add(rereviewKey(key));
  reviewerStarted.delete(key);
  context.reviewerMemory.unclaimed.delete(key);
  context.reviewerMemory.looks.delete(key);
  reviewerResumed.delete(key);
  reviewerReposts.delete(key);
  reviewerRereviewed.delete(key);
}
