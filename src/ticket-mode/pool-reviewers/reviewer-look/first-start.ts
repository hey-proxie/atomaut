// @ts-check
/** The first review a look starts for a head, and when its checks were first read green. */
import { isReviewHeld } from "../../merge-holds/on-purpose.ts";
import type { PoolContext } from "../../pool/pool-context.types.ts";
import { log } from "../../pool/pool-state.ts";
import type { ReviewerPort } from "../../reviewer-port/reviewer-port.ts";
import { isWaitingOnlyForReview, startedUnsettledWords } from "../pool-approval-coverage/waiting-for-review.ts";
import type { PostedPart } from "../reviewer-look.types.ts";
import { firstReviewKind } from "../reviewer-start-attempts.ts";
import type { ReviewedHead, StartAnswer } from "../reviewer-start-attempts.types.ts";
import { reviewerWait } from "../reviewer-start-attempts/fit-wait.ts";
import { isStillBlockedAt } from "../reviewer-start-attempts/head-holds.ts";
import { startWith } from "../reviewer-start-attempts/recorded-start.ts";
import type { PostedAndStartable, StartableAndEarly,StartForRequest } from "./first-start.types.ts";

export async function isStartableOf({ ctx: context, url, state }: ReviewedHead, { posted }: PostedPart): Promise<boolean> {
  const key = `${url}@${state.head}`;
  return !posted && !context.reviewerStarted.has(key) && !isReviewHeld(context, url) && !isStillBlockedAt(context, url, state) && (state.settled || await isWaitingOnlyForReview(context, url, state));
}

/**
 * The green bookkeeping of a look of the head of `on`: a head `startable` says a reviewer may be started for, once its checks have settled, is noted green,
 * and every other look forgets the head's green unless `posted` says its review is up.
 */
export function greenSeenOf(on: ReviewedHead, { posted, startable }: PostedAndStartable): void {
  const { ctx: context, url, state } = on;
  const key = `${url}@${state.head}`;
  if (startable && state.settled) noteGreen(context, key);
  else forgetGreen(context, url, posted || !state.settled ? null : key);
}

/**
 * The first start a look of the head of `on` makes: a reviewer for a head `startable` says no review has been seen to yet, and only while the pull request
 * still reads open -- early when `early` says so -- and the line that a head started while its checks are still not green was started.
 */
export async function firstStartOf(on: ReviewedHead, { startable, early }: StartableAndEarly): Promise<StartAnswer | null> {
  const { ctx: context, reviewer, url, state } = on;
  const key = `${url}@${state.head}`;
  if (!startable || (await context.codeHost.readPullState(url)) !== "OPEN") return null;
  const first = await (early === true ? startEarlyFor(on) : startFor(context, reviewer, { url, state }));
  if (first !== null && !state.settled && context.reviewerStarted.has(key)) log(await startedUnsettledWords(context, url, state));
  return first;
}

/**
 * Notes the first look that reads a head's checks settled green with no review on it, which the gap to its reviewer's start is counted from (A11-306).
 * @param context the pool
 * @param key the `url@head` of the head
 */
function noteGreen(context: PoolContext, key: string): void {
  if (!context.greenSeen.has(key)) context.greenSeen.set(key, context.now());
}

/**
 * Forgets the green read of every head of `url` but the one under `kept` (`url@head`; none when null): a new head is read afresh, and a head whose checks went red again, or whose review is posted, is counted from its next green (A11-306).
 * @param context the pool
 * @param url the pull request's address
 * @param kept the `url@head` whose green read stays, or null for none
 */
function forgetGreen(context: PoolContext, url: string, kept: string | null): void {
  for (const key of context.greenSeen.keys()) if (key !== kept && key.startsWith(`${url}@`)) context.greenSeen.delete(key);
}

/**
 * The first review of a head, whose refusals of herdr's count toward asking a person (A11-241). `how` says whether it replaces a retired reviewer, for the reviewer figures (A11-519).
 * @param context the pool
 * @param reviewer the reviewer port it starts the reviewer with
 * @param options the pull request, its review state at the head, and whether the start replaces a retired reviewer
 * @param options.url the pull request's address
 * @param options.state the pull request's review state at the head
 * @param options.how whether the start replaces a retired reviewer (`restarts`)
 */
export async function startFor(context: PoolContext, reviewer: ReviewerPort, { url, state, how = {} }: StartForRequest): Promise<StartAnswer> {
  if (await isWaitingForRoom({ ctx: context, reviewer, url, state })) return NO_ROOM;
  return startWith({ ctx: context, reviewer, url, state, kind: { ...(await firstReviewKind(context, url, state)), ...how, counts: true } });
}

/** What a start the host has no room for answers. */
const NO_ROOM: StartAnswer = { refusal: null, tookOver: null, skipped: "fit" };

/** Whether a `reviewer` for `head` of `state`, the pull request at `url` in the pool `context`, would wait to fit the host: asked before its brief is made, which reads the tracker (HEY-207), since a head that waits is not about to be briefed. One herdr already lists takes nothing more. */
async function isWaitingForRoom({ ctx: context, reviewer, url, state: { head } }: ReviewedHead): Promise<boolean> {
  return !await reviewer.live({ pr: url, head }) && reviewerWait(context, url, head) !== null;
}

/**
 * The first review of a head, started by the early pass of green heads (A11-306): the same start, whose refusals count nothing, since the full sweep counts them.
 * @param on the reviewed head, in the pool
 * @param on.ctx the pool
 * @param on.reviewer the reviewer port it starts the reviewer with
 * @param on.url the pull request's address
 * @param on.state the pull request's review state at the head
 */
async function startEarlyFor({ ctx: context, reviewer, url, state }: ReviewedHead): Promise<StartAnswer> {
  if (await isWaitingForRoom({ ctx: context, reviewer, url, state })) return NO_ROOM;
  return startWith({ ctx: context, reviewer, url, state, kind: { ...(await firstReviewKind(context, url, state)), counts: false } });
}
