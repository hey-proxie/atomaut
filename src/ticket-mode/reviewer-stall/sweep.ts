// @ts-check
/**
 * The reviewers that have stalled while herdr calls them working (HEY-260), recovered every 30 seconds, and the first attempt at a verdict a finished one left unposted (HEY-443, `first-attempt.ts`). On 2026-12-22 a reviewer sat for 40 minutes retrying a model at capacity: the pool trusts herdr's status, and nothing read the pane.
 *
 * Each head with a started reviewer is looked at under `oneLookAtATime`. `decide.ts` says what the look means; this module continues the reviewer (`ReviewerPort.nudge`), replaces it by the board's own restart (HEY-141),
 * which retires it first, so there are never two on one head and no verdict of a retired one is posted, and writes a `reviewer-stalled` signal for what it could not recover (`signals.ts`).
 */
import { attempt, attemptAsync, messageOf } from "../../lib/attempt.ts";
import { restartLostRereview, restartLostReviewer } from "../pool-reviewers/pool-review-by-hand.ts";
import { adoptRememberedReviewers, oneLookAtATime } from "../pool-reviewers/pool-reviewers.ts";
import { log } from "../pool/pool-state.ts";
import { earlierBlock, splitHeadKey, isReviewPostedAt, isReviewPostedSince } from "../reviewer-port/reviewer-port.ts";
import type { ReviewerPort, ReviewState } from "../reviewer-port/reviewer-port.ts";
import { decide, MAX_CONTINUES } from "./decide.ts";
import { attemptFirstVerdict } from "./first-attempt.ts";
import { readStalls, writeStall } from "./record.ts";
import { clearSignals, reportUnreadable, say, showing, writeSignals } from "./signals.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import type { Decision } from "./decide.types.ts";
import type { StallRecord } from "./record.types.ts";
import type { Head, Stalled } from "./sweep.types.ts";
import { untilStop } from "../pool/board-stop.ts";

/**
 * Look at every started reviewer of the pool once, recover the stalled ones, and report those that could not be recovered.
 *
 * @param context the pool whose reviewers are looked at
 */
export async function recoverStalledReviewers(context: PoolContext): Promise<void> {
  const { reviewer } = context;
  if (reviewer?.progress === undefined || reviewer.nudge === undefined) return clearSignals(context.settings.stateDir);
  const records = attempt(() => readStalls(context.settings.stateDir));
  if (!records.ok) return reportUnreadable(context.settings.stateDir, messageOf(records.error));
  adoptRememberedReviewers(context);
  const keys = await keysToLookAt(context, reviewer);
  for (const key of untilStop(keys)) await lookAtKey(context, reviewer, key);
  writeSignals(context);
}

/**
 * The heads to look at: each started or re-reviewed one whose pull request `reviewer` lists, and each one the pool keeps a record of.
 *
 * @param context the pool whose heads these are
 * @param reviewer the reviewer whose listed pull requests are read
 */
async function keysToLookAt(context: PoolContext, reviewer: ReviewerPort): Promise<ReadonlySet<string>> {
  const listed = new Set(await reviewer.listedPulls());
  const started = [...context.reviewerStarted, ...context.reviewerRereviewed].filter((key) => listed.has(splitHeadKey(key).url));
  return new Set([...started, ...Object.keys(readStalls(context.settings.stateDir))]);
}

/**
 * {@link lookAtHead} for `key`, on the pool and its `reviewer`, with what it throws said, so one pull request never stops the others.
 *
 * @param context the pool the head belongs to
 * @param reviewer the head's reviewer
 * @param key the `url@head` of the head
 */
async function lookAtKey(context: PoolContext, reviewer: ReviewerPort, key: string): Promise<void> {
  const { url, head } = splitHeadKey(key);
  const looked = await attemptAsync(() => oneLookAtATime(context, url, () => lookAtHead({ ctx: context, reviewer, ref: { pr: url, head }, key })));
  if (!looked.ok) log(`${url}: its reviewer could not be looked at for a stall: ${messageOf(looked.error)}`);
}

async function lookAtHead(head: Head): Promise<void> {
  const { ctx, reviewer, ref, key } = head;
  const before = readStalls(ctx.settings.stateDir)[key] ?? {};
  const look = await reviewer.progress!(ref);
  const decision = decide(before, look, ctx.now());
  if (isActedOn(decision.record)) await followUp(head, before, decision);
  else writeStall(ctx.settings.stateDir, key, look === null ? null : decision.record);
  if (decision.action === "none") await attemptFirstVerdict(head, look);
}

/** Whether anything was seen or done for a head, by its record's `stalledAt`, `continuedAt`, `replacedAt`, `failed` and `fallback`: a healthy one asks nothing of the code host. */
const isActedOn = ({ stalledAt, continuedAt, replacedAt, failed, fallback }: StallRecord): boolean => [stalledAt, continuedAt, replacedAt, failed, fallback].some((each) => each !== undefined);

/** Keeps the decision's `record` of `head`, whose record was `before`, and takes its `action`, unless the pull request is over, which drops the record, or cannot be read, which leaves it for the next look. */
async function followUp(head: Head, before: StallRecord, { record, action }: Decision): Promise<void> {
  const { ctx, ref, key } = head;
  const standing = await standingOf(head);
  if (standing === "over") return writeStall(ctx.settings.stateDir, key, null);
  if (standing === "unread" && action !== "none") return;
  writeStall(ctx.settings.stateDir, key, record);
  if (record.failed !== undefined && before.failed === undefined) say(ref, `its stalled reviewer was not recovered: ${record.failed}`);
  if (standing === "unread") return;
  if (action === "nudge") await continueReviewer(head, record);
  else if (action === "replace") await replaceReviewer({ head, record, state: standing });
}

/** What the code host says of `head`, read past the shared copy: its state while a review is still owed there, `over` once it moved, closed or was reviewed, or `unread`. */
async function standingOf(head: Head): Promise<ReviewState | "over" | "unread"> {
  const { ctx, ref } = head;
  const state = await ctx.codeHost.readReviewState(ref.pr, { fresh: true });
  const pull = state === null ? null : await ctx.codeHost.readPullState(ref.pr);
  if (state === null || pull === null) return "unread";
  const isOver = pull !== "OPEN" || state.head !== ref.head || isReviewed(head, state);
  return isOver ? "over" : state;
}

/** Whether the verdict the reviewer of the head `key` in `ctx` is after is posted by `state`: any review at it, or, for a re-review, one posted since it started, the head carrying the review it answers. */
function isReviewed({ ctx, key }: Head, state: ReviewState): boolean {
  if (!ctx.reviewerRereviewed.has(key)) return isReviewPostedAt(state.reviews, state.head);
  const look = ctx.reviewerMemory.looks.get(key);
  return look !== undefined && isReviewPostedSince(state.reviews, state.head, look.at);
}

/** Interrupts, through `reviewer`, the stalled reviewer for `ref`, whose head is `key` in `ctx` and whose record is `record`, and tells it to continue. A refused continue counts as one of its tries. */
async function continueReviewer({ ctx, reviewer, ref, key }: Head, record: StallRecord): Promise<void> {
  const counted: StallRecord = { ...record, continuedAt: [...(record.continuedAt ?? []), ctx.now()] };
  // eslint-disable-next-line clean-code/ai-no-inline-comments -- the order is the point, and no name says why
  // Kept before it is sent, so a board stopped in between does not send it twice.
  await writeStall(ctx.settings.stateDir, key, { ...counted, rebase: true });
  say(ref, `its reviewer is stalled (${showing(record)}), so it is interrupted and told to continue (${counted.continuedAt!.length} of ${MAX_CONTINUES})`);
  const answer = await reviewer.nudge!(ref);
  if (!("refusal" in answer)) return;
  say(ref, answer.refusal);
  writeStall(ctx.settings.stateDir, key, counted);
}

/** Retires the stalled reviewer of `head`, of the given `record` and `state`, and starts another, by the board's own restart: the re-review form for a head being re-reviewed. */
async function replaceReviewer({ head, record, state }: Stalled): Promise<void> {
  const { ctx, ref, key } = head;
  const replaced: StallRecord = { ...record, replacedAt: ctx.now(), rebase: true };
  await writeStall(ctx.settings.stateDir, key, replaced);
  say(ref, `its reviewer is stalled (${showing(record)}), so it is retired and another is started`);
  const restart = isRereviewing(head, state) ? restartLostRereview : restartLostReviewer;
  const restarted = await attemptAsync(() => restart(ctx, ref.pr));
  if (restarted.ok) return say(ref, restarted.value.said);
  const failed = messageOf(restarted.error);
  writeStall(ctx.settings.stateDir, key, { ...replaced, failed });
  say(ref, `its stalled reviewer was not recovered: ${failed}`);
}

/** Whether the reviewer of the head `key` in `ctx`, whose pull request is in `state`, is re-reviewing: its block stands at the head, or at an earlier commit a rebase left (HEY-250). */
function isRereviewing({ ctx, key }: Head, state: ReviewState): boolean {
  return ctx.reviewerRereviewed.has(key) && (isReviewPostedAt(state.reviews, state.head) || earlierBlock(state.reviews, state.head) !== null);
}
