/**
 * The first attempt at a verdict a finished reviewer left unposted (HEY-443), made within a minute of the end of its turn (HEY-550): the file is posted, or a fresh reviewer is started. Everything after that stays with the feedback sweep.
 *
 * A TURN IS OVER when the pane reads idle with the same output for {@link QUIET_TURN_MS}, or the pane is gone. The memory of this is in the process only, so a restarted board starts the clock again.
 */
import { statSync } from "node:fs";

import { attempt } from "../../lib/attempt.ts";
import type { ReviewerProgress } from "../../plugins/contracts/reviewer.types.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { reviewerUnits } from "../pool-reviewers/end-reviewer.ts";
import { closeAnsweredReviewer } from "../pool-reviewers/reviewer-look/answered-close.ts";
import { attemptFirstPost } from "../pool-reviewers/unposted-verdicts.ts";
import { isReviewPostedAt, isReviewPostedSince, type ReviewState, startOfLook } from "../reviewer-port/reviewer-port.ts";
import { endReviewerScopes } from "../run-scope/end-reviewer-scopes.ts";
import type { QuietTurn } from "./first-attempt.types.ts";
import type { Head } from "./sweep.types.ts";

/** How long a pane must show the same output, idle, and a verdict file go unwritten, before the turn is taken as over. */
export const QUIET_TURN_MS = 25_000;
/** A reviewer just started reads idle before it has taken its order, so its quiet is counted from no earlier than this. */
export const SETTLING_IN_MS = 30_000;

/** The output a gone pane is remembered under. No digest is empty. */
const GONE = "";

const quietTurns = new WeakMap<PoolContext, Map<string, QuietTurn>>();

/**
 * Makes the first attempt for `head` when its reviewer's turn has just ended, as `look` shows it: once for each ended turn.
 *
 * @param head the head, its reviewer and its pool
 * @param look what the reviewer's pane shows, null when there is none to judge
 */
export async function attemptFirstVerdict(head: Head, look: ReviewerProgress | null): Promise<void> {
  if (look !== null && "unread" in look) return;
  const turns = turnsOf(head.ctx);
  const output = await quietOutputOf(head, look);
  if (output === null) turns.delete(head.key);
  else await seeToQuietTurn(head, turns, output);
}

function turnsOf(context: PoolContext): Map<string, QuietTurn> {
  const turns = quietTurns.get(context) ?? new Map<string, QuietTurn>();
  quietTurns.set(context, turns);
  return turns;
}

/** What the pane of the `reviewer` for `ref`, idle or gone, shows as `look` read it, or null while its turn runs or it stopped on an error, which is the stall's. */
async function quietOutputOf({ reviewer, ref }: Head, look: ReviewerProgress | null): Promise<string | null> {
  if (look === null) return await reviewer.settled(ref) === "working" ? null : GONE;
  if ("unread" in look) return null;
  return look.idle === true && look.error === null ? look.output : null;
}

/** Keeps in `turns` since when `head` has shown `output`, and makes the attempt once that has been long enough. */
async function seeToQuietTurn(head: Head, turns: Map<string, QuietTurn>, output: string): Promise<void> {
  const { ctx, key } = head;
  const known = turns.get(key);
  const turn = known?.output === output ? known : { output, since: Math.max(ctx.now(), startedAt(head) + SETTLING_IN_MS), isSeenTo: false };
  turns.set(key, turn);
  if (turn.isSeenTo || await isStillSettling(head, turn)) return;
  if (await wasSeenTo(head, output)) turns.set(key, { ...turn, isSeenTo: true });
}

/** Whether the turn of `head` may still be going on: a pane still there, showing `output` `since` a time, whose quiet or verdict file is too new. */
async function isStillSettling(head: Head, { output, since }: QuietTurn): Promise<boolean> {
  if (output === GONE) return false;
  const writtenAt = await verdictWrittenAt(head);
  return head.ctx.now() - Math.max(since, writtenAt) < QUIET_TURN_MS;
}

/** When the reviewer of `head` started, as the pool `ctx` kept it under `key`, or 0 when the pool did not keep it. */
function startedAt({ ctx, key }: Head): number {
  const look = ctx.reviewerMemory.looks.get(key);
  return look === undefined ? 0 : startOfLook(look);
}

/** When the verdict file the `reviewer` wrote for `ref` was last written, or 0 when there is none. */
async function verdictWrittenAt({ reviewer, ref }: Head): Promise<number> {
  const file = await reviewer.verdictFileOf(ref);
  if (file === null) return 0;
  const written = attempt(() => statSync(file).mtimeMs);
  return written.ok ? written.value : 0;
}

/** Looks at the pull request of `head` once, afresh: closes its reviewer when the verdict it owed is posted, else makes the attempt that reviewer, whose pane showed `output`, is owed. False when the pull request could not be read, so the next look asks again. */
async function wasSeenTo(head: Head, output: string): Promise<boolean> {
  const { ctx, reviewer, ref } = head;
  const state = await ctx.codeHost.readReviewState(ref.pr, { fresh: true });
  const pull = state === null ? null : await ctx.codeHost.readPullState(ref.pr);
  if (state === null || pull === null) return false;
  if (pull !== "OPEN" || state.head !== ref.head) return true;
  if (isReviewed(head, state)) await endReview(head, state);
  else await attemptFirstPost({ ctx, reviewer, url: ref.pr, state }, { isStillEnded: () => isStillOver(head, output) });
  return true;
}

/** Whether the verdict the reviewer of the head `key` in `ctx` is after is posted by `state`: any review at it, or, for a re-review, one posted since it started, the head carrying the review it answers. */
export function isReviewed({ ctx, key }: Head, state: ReviewState): boolean {
  if (!ctx.reviewerRereviewed.has(key)) return isReviewPostedAt(state.reviews, state.head);
  const look = ctx.reviewerMemory.looks.get(key);
  return look !== undefined && isReviewPostedSince(state.reviews, state.head, look.at);
}

/** Ends the review of a head, whose `state` shows its verdict posted (HEY-559): closes the `reviewer` for `ref` on the pool `ctx`, or, when its pane is gone already, ends what it left running. */
async function endReview({ ctx, reviewer, ref }: Head, state: ReviewState): Promise<void> {
  if (await reviewer.live(ref)) await closeAnsweredReviewer({ ctx, reviewer, url: ref.pr, state });
  else await endReviewerScopes(ctx, reviewerUnits(ctx, { reviewer, pr: ref.pr, head: ref.head }));
}

/** Whether the turn of `head`, which showed `output`, is still over, its pane read again: gone, or idle and showing the same. */
async function isStillOver(head: Head, output: string): Promise<boolean> {
  const now = await quietOutputOf(head, await head.reviewer.progress?.(head.ref) ?? null);
  return now === GONE || now === output;
}
