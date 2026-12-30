// @ts-check
/** Starts a re-review by the pool's one start path, and the one the host had no room for. */
import type { ReviewBrief } from "../../../plugins/contracts/reviewer.types.ts";
import type { PoolContext } from "../../pool/pool-context.types.ts";
import { heldBy } from "../../pool/standoff/pool-standoff/rereview-record.ts";
import type { Look } from "../../reviewer-port/reviewer-memory-file.types.ts";
import { canBeAnswered, reviewVerdict } from "../../reviewer-port/reviewer-port.ts";
import { bodyOf, briefOf } from "../reviewer-start-attempts.ts";
import type { Answers, ReviewedHead, StartAnswer } from "../reviewer-start-attempts.types.ts";
import { rememberReviewers, rereviewKey } from "../reviewer-start-attempts/memory-file.ts";
import { startWith } from "../reviewer-start-attempts/recorded-start.ts";
import { rereviewBrief } from "../reviewer-start-attempts/rereview-brief.ts";
import { decidedSince } from "./answers-since.ts";

/**
 * Starts a re-review of a head by the pool's one start path: the claim lets a re-review take a head whose verdict is posted.
 *
 * The changed Decisions lines are worked out again after the brief's read of the ticket (HEY-207), so those lines, the brief and the look this start records agree.
 *
 * @param on the pool `context`, its `reviewer`, and the pull request's `url` and `state`
 * @param answers what the brief tells the reviewer has answered its review
 */
export async function startRereview(on: ReviewedHead, answers: Answers): Promise<StartAnswer> {
  const { ctx: context, url, state } = on;
  const brief = await briefOf(context, url, state);
  const held = heldBy(context, url);
  const decided = decidedSince(on, held, context.reviewerMemory.looks.get(`${url}@${state.head}`));
  return startBriefedRereview(on, rereviewBrief(brief, held, { ...answers, decided }));
}

/** Start a re-review of the head of `on`, its `context`, `reviewer`, `url` and `state`, with `brief`. */
export async function startBriefedRereview(on: ReviewedHead, brief: ReviewBrief): Promise<StartAnswer> {
  const { ctx: context, reviewer, url, state, fresh, standsIn } = on;
  const marks = { ...(fresh !== undefined && { restarts: true as const }), ...(standsIn !== undefined && { standsIn }) };
  const started = await startWith({ ctx: context, reviewer, url, state, kind: { recorded: context.reviewerRereviewed, droppedKey: rereviewKey, says: "to re-review", brief, adopts: false, body: bodyOf(state), counts: fresh?.counts ?? true, ...marks } });
  keepOwed(on, brief, started);
  if (standsIn !== undefined && fresh === undefined && started.label !== undefined) forgetAttempts(context, `${url}@${state.head}`);
  return started;
}

/** Forgets, in the pool `context`, the attempts made at the verdict of the head `key`: a reviewer started by hand or by the board in place of another counts its own (HEY-145). */
export function forgetAttempts(context: PoolContext, key: string): void {
  if (context.reviewerReposts.delete(key)) rememberReviewers(context);
}

/** Keep in `context` the `brief` of a re-review that `replaces` a retired reviewer of `url`, and is no cycle's `fresh` one, while the host has no room for it (`skipped`, HEY-143) or its claim cannot be made (a `refusal` with `unclaimed`, HEY-337), and forget it once the start for the head of `state` is started or refused for anything else. */
function keepOwed({ ctx: context, url, state, replaces, fresh }: ReviewedHead, brief: ReviewBrief, { skipped, refusal, unclaimed }: StartAnswer): void {
  const key = `${url}@${state.head}`;
  const isUnmade = refusal !== null && unclaimed !== undefined;
  if (skipped !== "fit" && skipped !== "paperwork" && !isUnmade) context.fit.owed.delete(key);
  else if (replaces === true && fresh === undefined) context.fit.owed.set(key, brief);
}

/** Whether `brief` tells a re-reviewer the same had answered the review as the start `look` is of was told. PURE. */
const isSameSummons = (brief: ReviewBrief, look: Look | undefined): boolean => JSON.stringify(brief.rereview) === JSON.stringify(look?.rereview);

/**
 * The re-review owed to the head of `on`, its `context`, `reviewer`, `url` and `state` (HEY-143), started if it now fits the host, or null when none is owed, a reviewer is live for the head, or its review no longer asks for one.
 * One briefed as the head's last start was is that re-review again (HEY-145), and keeps its look.
 */
export async function owedRereview(on: ReviewedHead): Promise<StartAnswer | null> {
  const { ctx: context, reviewer, url, state } = on;
  const key = `${url}@${state.head}`;
  const brief = context.fit.owed.get(key);
  if (brief === undefined || await reviewer.live({ pr: url, head: state.head })) return null;
  const again = isSameSummons(brief, context.reviewerMemory.looks.get(key)) ? { standsIn: true as const } : {};
  if (canBeAnswered(reviewVerdict(state.reviews, state.head))) return startBriefedRereview({ ...on, replaces: true, ...again }, brief);
  context.fit.owed.delete(key);
  return null;
}
