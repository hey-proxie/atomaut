// @ts-check
/**
 * The reviewers that have stalled while herdr calls them working (HEY-260), recovered once a minute. On 2026-12-22 a reviewer sat for 40 minutes retrying a model at capacity: the pool trusts herdr's status, and nothing read the pane.
 *
 * Each head with a started reviewer is looked at under `oneLookAtATime`. `decide.ts` says what the look means; this module continues the reviewer (`ReviewerPort.nudge`), replaces it by the board's own restart (HEY-141),
 * which retires it first, so there are never two on one head and a retired one posts nothing, and writes a `reviewer-stalled` signal for what it could not recover (`signals.ts`). A verdict written and not posted before a replacement is posted in its place.
 */
import { attemptAsync, messageOf } from "../../lib/attempt.ts";
import { withoutKeys } from "../../lib/without-keys.ts";
import type { ReviewerRef } from "../../plugins/contracts/reviewer.ts";
import type { PoolContext } from "../pool-context.ts";
import { restartLostRereview, restartLostReviewer } from "../pool-review-by-hand.ts";
import { adoptRememberedReviewers, oneLookAtATime } from "../pool-reviewers.ts";
import { log } from "../pool-state.ts";
import { earlierBlock, reviewPostedAt, reviewPostedSince, splitHeadKey, type ReviewerPort, type ReviewState } from "../reviewer-port.ts";
import { decide, MAX_CONTINUES, type Decision } from "./decide.ts";
import { readStalls, writeStall, type StallRecord } from "./record.ts";
import { clearSignals, say, showing, writeSignals } from "./signals.ts";

/** One head's look: the pool, its reviewer, the head and its `url@head`. */
type Head = Readonly<{ ctx: PoolContext; reviewer: ReviewerPort; ref: ReviewerRef; key: string }>;

/** A stalled head to act on: its look, its record and what the code host says of it. */
type Stalled = Readonly<{ head: Head; record: StallRecord; state: ReviewState }>;

/** Look at every started reviewer of `ctx` once, recover the stalled ones, and report those that could not be recovered. */
export async function recoverStalledReviewers(ctx: PoolContext): Promise<void> {
  const { reviewer } = ctx;
  if (reviewer?.progress === undefined || reviewer.nudge === undefined) return clearSignals(ctx.settings.stateDir);
  adoptRememberedReviewers(ctx);
  for (const key of await keysToLookAt(ctx, reviewer)) await lookAtKey(ctx, reviewer, key);
  writeSignals(ctx);
}

/** The heads to look at: each started or re-reviewed one whose pull request `reviewer` lists, and each one `ctx` keeps a record of. */
async function keysToLookAt(ctx: PoolContext, reviewer: ReviewerPort): Promise<ReadonlySet<string>> {
  const listed = new Set(await reviewer.listedPulls());
  const started = [...ctx.reviewerStarted, ...ctx.reviewerRereviewed].filter((key) => listed.has(splitHeadKey(key).url));
  return new Set([...started, ...Object.keys(readStalls(ctx.settings.stateDir))]);
}

/** {@link lookAtHead} for `key`, on `ctx` and its `reviewer`, with what it throws said, so one pull request never stops the others. */
async function lookAtKey(ctx: PoolContext, reviewer: ReviewerPort, key: string): Promise<void> {
  const { url, head } = splitHeadKey(key);
  const looked = await attemptAsync(() => oneLookAtATime(ctx, url, () => lookAtHead({ ctx, reviewer, ref: { pr: url, head }, key })));
  if (!looked.ok) log(`${url}: its reviewer could not be looked at for a stall: ${messageOf(looked.error)}`);
}

async function lookAtHead(head: Head): Promise<void> {
  const { ctx, reviewer, ref, key } = head;
  const before = readStalls(ctx.settings.stateDir)[key] ?? {};
  const look = await reviewer.progress!(ref);
  const decision = decide(before, look, ctx.now());
  if (!isActedOn(decision.record)) return writeStall(ctx.settings.stateDir, key, look === null ? null : decision.record);
  await followUp(head, before, decision);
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
  if (action === "replace") await replaceReviewer({ head, record, state: standing });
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
  if (!ctx.reviewerRereviewed.has(key)) return reviewPostedAt(state.reviews, state.head);
  const look = ctx.reviewerMemory.looks.get(key);
  return look !== undefined && reviewPostedSince(state.reviews, state.head, look.at);
}

/** Interrupts, through `reviewer`, the stalled reviewer for `ref`, whose head is `key` in `ctx` and whose record is `record`, and tells it to continue. A refused continue counts as one of its tries. */
async function continueReviewer({ ctx, reviewer, ref, key }: Head, record: StallRecord): Promise<void> {
  const counted: StallRecord = { ...record, continuedAt: [...(record.continuedAt ?? []), ctx.now()] };
  // eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the order is the point, and no name says why
  // Kept before it is sent, so a board stopped in between does not send it twice.
  writeStall(ctx.settings.stateDir, key, { ...counted, rebase: true });
  say(ref, `its reviewer is stalled (${showing(record)}), so it is interrupted and told to continue (${counted.continuedAt!.length} of ${MAX_CONTINUES})`);
  const answer = await reviewer.nudge!(ref);
  if (!("refusal" in answer)) return;
  say(ref, answer.refusal);
  writeStall(ctx.settings.stateDir, key, counted);
}

/** Retires the stalled reviewer of `head`, of the given `record` and `state`, and starts another, by the board's own restart: the re-review form for a head being re-reviewed. A verdict it wrote and never posted is posted instead. */
async function replaceReviewer({ head, record, state }: Stalled): Promise<void> {
  const { ctx, ref, key } = head;
  const isRereview = isRereviewing(head, state);
  if (!isRereview && await postWrittenVerdict(head)) return;
  writeStall(ctx.settings.stateDir, key, { ...withoutKeys(record, "failed"), replacedAt: ctx.now(), rebase: true });
  say(ref, `its reviewer is stalled (${showing(record)}), so it is retired and another is started`);
  const restart = isRereview ? restartLostRereview : restartLostReviewer;
  const restarted = await attemptAsync(() => restart(ctx, ref.pr));
  if (restarted.ok) return say(ref, restarted.value.said);
  keepFailure(head, record, messageOf(restarted.error));
}

/** Keeps on the `record` of a head why its replacement `failed`, under its `key` in `ctx`, and says it of `ref`. */
function keepFailure({ ctx, ref, key }: Head, record: StallRecord, failed: string): void {
  // eslint-disable-next-line clean-code-book/ai-no-inline-comments -- why the record loses what was just written is in no name
  // No `replacedAt`: a failure that passes must not use up the one replacement, so the next look tries again.
  writeStall(ctx.settings.stateDir, key, { ...record, failed });
  say(ref, `its stalled reviewer was not recovered: ${failed}`);
}

/** Posts, through the verdict door of `reviewer`, the verdict file it wrote for `ref` and did not post; false when it wrote none or the door refuses it. */
async function postWrittenVerdict({ reviewer, ref }: Head): Promise<boolean> {
  const file = reviewer.verdictFileOf(ref);
  if (file === null) return false;
  const answer = await reviewer.repostVerdict(ref, file);
  say(ref, "posted" in answer ? "posted the verdict its stalled reviewer had written" : answer.refusal);
  return "posted" in answer;
}

/** Whether the reviewer of the head `key` in `ctx`, whose pull request is in `state`, is re-reviewing: its block stands at the head, or at an earlier commit a rebase left (HEY-250). */
function isRereviewing({ ctx, key }: Head, state: ReviewState): boolean {
  return ctx.reviewerRereviewed.has(key) && (reviewPostedAt(state.reviews, state.head) || earlierBlock(state.reviews, state.head) !== null);
}
