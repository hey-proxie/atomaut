// @ts-check
import { existsSync, readFileSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import { reviewVerdict as readVerdict } from "../../../review/review-verdict.ts";
import type { Reply } from "../../../plugins/contracts/code-host.types.ts";
import { samePullMoved } from "../../repo-moves/moves.ts";
import { pullsOf } from "../../board-view/view-types-and-filters.ts";
import { blockTextOf, REPLIES_KEPT, settleDecision } from "./pool-deciding.ts";
import { log, messageOf, runPlace, update } from "../pool-state.ts";
import { planDecisions } from "../../pool-ticket-text/pool-ticket-text.ts";
import type { Entry, Queue } from "../../queue/queue-entries-and-outcomes.ts";
import type { PlannerDecision } from "../../queue/standoff-types.ts";
import type { Decided } from "../../queue/queue-standoff.ts";
import { decisionUnrecorded, plannerDecided, recordRereview, standoffRound, workerRoundEnded } from "../../queue/queue-standoff.ts";
import { logHas } from "../../queue/run-log.ts";
import { decisionVerdict, earlierBlock, reviewVerdict, standingBlock } from "../../reviewer-port/reviewer-port.ts";
import type { Look, ReviewerPort, ReviewState } from "../../reviewer-port/reviewer-port.ts";
import { decisionsOf } from "../../decisions/ticket-decisions.ts";
import { STANDOFF_DECISION_FILE } from "../../round-limits/standoff-files.ts";
import { parseStandoffDecision } from "../../round-limits/standoff-decision.ts";
import { disputedDecision } from "../../round-limits/standoff-dispute.ts";
import { isRereviewComment, rereviewComment, standoffPlannerFeedback, standoffWorkerFeedback } from "../../round-limits/standoff-words.ts";
import { attemptAsync } from "../../../lib/attempt.ts";
import type { Verdict } from "../../../review/review-verdict.types.ts";
import { isSamePull } from "../../board-view/pull-url.ts";
import type { PoolContext } from "../pool-context.types.ts";

/**
 * The run of the queue that holds the pull request at `url`, under the name it was recorded with or the one its repository has since moved to (HEY-152), or undefined when none does (one a person opened, or a run since removed).
 * @param ctx the pool
 * @param url the pull request's address
 */
export const heldBy = (ctx: PoolContext, url: string): Entry | undefined => {
  const queue = ctx.store.get();
  const holding = (same: (held: string) => boolean): Entry | undefined => queue.entries.find((entry) => pullsOf(entry).some((pull) => same(pull.url)));
  return holding((held) => isSamePull(held, url)) ?? holding((held) => samePullMoved(queue.repoMoves, held, url));
};

/** How the verdict door names the copy it keeps of a verdict it refuses (`keep_refused_verdict` in `pr-review-verdict.sh`): a verdict file with this name was refused by the door, and the reviewer's own was not. */
const REFUSED_PREFIX = "refused-";

/** How the board's log says a re-review the door refused ended, by its verdict. */
const ENDED_AS: Readonly<Record<Verdict, string>> = { "not-convinced": "still not convinced", convinced: "convinced, but the verdict door refused it", "needs-decision": "asking for a decision" };

/** Whether the board's own record of a re-review is among `replies` already, posted at `since` or after. */
const recordedOnPull = (replies: readonly Reply[], since: number): boolean => replies.some(({ text, at }) => isRereviewComment(text) && at >= since);

/**
 * The pool's memory of a re-review recorded for a pull request no run holds (it keeps no log): one key for each re-review, which began at `since`.
 * @param re a re-review of a pull request
 * @param re.url the pull request's address
 * @param re.head the commit the re-review looked at
 * @param re.since when the re-review began
 */
const memoOf = ({ url, head, since }: ReReview): string => `${url}@${head}#rereview-recorded@${since}`;

/** A re-review of `url` at `head` that began at `since`. */
type ReReview = Readonly<{ url: string; head: string; since: number }>;

/**
 * Whether the re-review was recorded already: the run's log says so when a run holds the pull request, and the pool's memory of the sweep does when none does.
 * @param ctx the pool
 * @param held the run that holds the pull request, if any
 * @param re the re-review
 */
const wasRecorded = (ctx: PoolContext, held: Entry | undefined, re: ReReview): boolean =>
  (held === undefined ? ctx.refusedHeads.has(memoOf(re)) : logHas(ctx.store.get(), held.ticket.key, (event) => event.kind === "rereview" && samePullMoved(ctx.store.get().repoMoves, event.url, re.url) && event.head === re.head && event.at >= re.since));

/** Whether the refused verdict of the re-review `re` is recorded already, by the pool `ctx`. It looks at no checkout, so it costs a sweep nothing. */
export const rereviewRecorded = (ctx: PoolContext, re: ReReview): boolean => wasRecorded(ctx, heldBy(ctx, re.url), re);

/** What `recordRefusedRereview` asks of the pool's sweep: the worker's replies since the block, or null when they could not be read, where to keep a refused ask, and where to mark a refusal that stands over a block at an earlier commit. */
type RefusalSeams = Readonly<{
  repliesSince: (since: number) => Promise<readonly Reply[] | null>;
  keepAsk: (verdict: string) => void;
  markRefusedOver: (commit: string) => void;
}>;

/** A block the door refused a second verdict over: the review, and `over`, its commit when that is not the head (HEY-250). */
type RefusedBlock = Readonly<{ at: number; over?: string }>;

/**
 * A RE-REVIEW THE VERDICT DOOR REFUSED IS RECORDED (A11-290): the `reviewer` of the head of `state`, the pull request at `url`, with a standing block has ended or is gone ({@link refusedBlockOf}), no second review was posted, and it left a verdict file written
 * since its look began. Its verdict and reasons are logged on the run that holds the pull request, as a `rereview` event ("rereview: still not convinced"), the stand-off is opened for a `not convinced` one (a `needs a decision` one opens none, and is put before a person by {@link decisionAskedOf}), and the result is commented on
 * the pull request. Once for each re-review: the log is what says it was done, or, for a pull request no run holds, the pool `ctx`'s memory of the sweep. `repliesSince` reads the worker's replies after the block, `keepAsk` is handed the refused verdict's text before the record is written,
 * since no later sweep reads the file again (HEY-82), and `markRefusedOver` marks the head's look once a refusal over an earlier commit's block is recorded (HEY-250).
 * A re-review that stays not convinced at an unchanged head is never lost: the verdict door keeps a copy of the verdict it refused, and this reads it once the reviewer has ended.
 * Replies that could not be read are not "no reply": whether the worker disputed a decision is unknown, so nothing is recorded on this sweep, and the next sweep asks again.
 * A comment already on the pull request says the re-review was recorded, after a restart or for a pull request no run holds, so it is not posted again.
 * @param ctx the pool
 * @param reviewer the reviewer of the head
 * @param given the pull request's address, the review state of the head, and the seams
 * @param given.url the pull request's address
 * @param given.state the review state of the head
 * @param given.seams the worker's replies (`repliesSince` reads them since a time, or null when they cannot be read), the refused ask's keeper (`keepAsk` keeps the refused verdict's text) and the refusal's mark (`markRefusedOver` marks a refusal over a block at an earlier commit)
 */
export async function recordRefusedRereview(ctx: PoolContext, reviewer: ReviewerPort, given: { url: string; state: ReviewState; seams: RefusalSeams }): Promise<void> {
  const { url, state, seams } = given;
  const { head } = state;
  const block = await refusedBlockOf({ ctx, reviewer }, url, state);
  const look = ctx.reviewerMemory.looks.get(`${url}@${head}`);
  if (block === null || look === undefined) return;
  await recordRefusal({ ctx, reviewer, url, state, block, look, seams });
}

/** A re-review of a blocked head that was looked at, with what the sweep knows of it. */
type Pending = Readonly<{ ctx: PoolContext; reviewer: ReviewerPort; url: string; state: ReviewState; block: RefusedBlock; look: Look; seams: RefusalSeams }>;

/** The refused verdict of a re-review that is to be recorded, with the run that holds the pull request and the re-review's replies. */
type Found = Readonly<{ refused: Readonly<{ text: string; verdict: Verdict }>; held: Entry | undefined; began: ReReview; said: readonly Reply[] }>;

/**
 * Record the refused re-review of `rereview` once, when the door refused its verdict and the worker's replies can be read.
 * @param rereview what the sweep knows of the re-review
 */
async function recordRefusal(rereview: Pending): Promise<void> {
  const held = heldBy(rereview.ctx, rereview.url);
  const began = { url: rereview.url, head: rereview.state.head, since: rereview.look.at };
  if (wasRecorded(rereview.ctx, held, began)) return markIfNotConvinced(rereview);
  const refused = refusedVerdictOf(rereview.reviewer, { pr: rereview.url, head: rereview.state.head }, rereview.look.at);
  if (refused === null || !recordsNow(rereview.block, refused.verdict, held)) return;
  const said = await rereview.seams.repliesSince(rereview.block.at);
  if (said === null) return;
  await recordAnswered(rereview, { refused, held, began, said });
}

/**
 * Mark the head's look over an earlier block, when the door's refusal over it is a not-convinced one.
 * @param rereview what the sweep knows of the re-review
 */
function markIfNotConvinced(rereview: Pending): void {
  if (rereview.block.over !== undefined && refusedNotConvincedSince(rereview.reviewer, { pr: rereview.url, head: rereview.state.head }, rereview.look.at)) markBlockOver(rereview);
}

/**
 * Keep the refused verdict's text and record the re-review, unless a comment on the pull request says it was recorded already.
 * @param rereview what the sweep knows of the re-review
 * @param found the refused verdict, the run that holds the pull request, and the replies
 */
async function recordAnswered(rereview: Pending, found: Found): Promise<void> {
  rereview.seams.keepAsk(found.refused.text);
  rereview.ctx.refusedHeads.add(memoOf(found.began));
  if (found.held === undefined && recordedOnPull(found.said, rereview.look.at)) return markBlockOver(rereview);
  await recordNew(rereview, found);
}

/**
 * Log the re-review as recorded, on the run that holds the pull request and on the pull request, and mark the look.
 * @param rereview what the sweep knows of the re-review
 * @param found the refused verdict, the run that holds the pull request, and the replies
 */
async function recordNew(rereview: Pending, found: Found): Promise<void> {
  const { held, refused, said } = found;
  const replies = said.filter(({ text }) => !isRereviewComment(text));
  const reply = replies.length === 0 ? null : replies.map(({ text }) => text.trim()).join("\n\n").slice(-REPLIES_KEPT);
  log(`${rereview.url}: the re-review at ${rereview.state.head.slice(0, 8)} ended ${ENDED_AS[refused.verdict]}; recorded`);
  const blockAt = rereview.block.over === undefined ? {} : { blockAt: rereview.block.over };
  if (held !== undefined) update(rereview.ctx, (queue) => recordRereview(queue, held.ticket.key, { result: { url: rereview.url, head: rereview.state.head, ...blockAt, review: blockTextOf(rereview.state), verdict: refused.verdict, reasons: refused.text, reply, decisions: rereview.look.decided ?? null }, now: rereview.ctx.now() }));
  await commentRefused(rereview.ctx, rereview.url, rereviewComment({ head: rereview.state.head, ...blockAt }, refused.verdict, refused.text));
  markBlockOver(rereview);
}

/**
 * Mark the head's look as refused over the block at its earlier commit, when the block is at one.
 * @param rereview what the sweep knows of the re-review
 */
function markBlockOver(rereview: Pending): void {
  if (rereview.block.over !== undefined) rereview.seams.markRefusedOver(rereview.block.over);
}

/**
 * The block a verdict of the head of `state`, the pull request at `url`, may have been refused over, once the `reviewer` of the pool `ctx` has ended or is gone; null when there is none to record. A block posted at the head needs a re-review of it
 * (`reviewerRereviewed`). One at an earlier commit, among `reviews`, needs none: a head rebased with an equal patch keeps the block there, and its first reviewer was already refused (HEY-250). That one is not asked for again once the look says it was
 * recorded (`refusedOver`), which also stops the retry of the refused verdict and lets an answer summon a re-review.
 * @param deps the pool and the reviewer
 * @param deps.ctx the pool
 * @param deps.reviewer the reviewer of the head
 * @param url the pull request's address
 * @param state the review state of the head
 * @param state.head the commit the review is of
 * @param state.reviews the reviews of the pull request
 */
async function refusedBlockOf({ ctx, reviewer }: Readonly<{ ctx: PoolContext; reviewer: ReviewerPort }>, url: string, { head, reviews }: ReviewState): Promise<RefusedBlock | null> {
  const key = `${url}@${head}`;
  const posted = standingBlock(reviews, head);
  const block = posted ?? earlierBlock(reviews, head);
  const look = ctx.reviewerMemory.looks.get(key);
  if (look === undefined || block === null) return null;
  const owed = posted === null ? look.refusedOver === undefined : ctx.reviewerRereviewed.has(key);
  if (!owed || await reviewer.settled({ pr: url, head }) === "working") return null;
  return { at: block.at, ...(posted === null ? { over: block.commit } : {}) };
}

/**
 * Whether the refused `verdict` is one the board records over `block`: over a block at an earlier commit only a `not-convinced` one, and only once the run `held`, which holds the pull request, has finished, since a stand-off opens on a finished run alone and no
 * other path would find the block at this head later (HEY-250). PURE.
 */
const recordsNow = (block: RefusedBlock, verdict: Verdict, held: Entry | undefined): boolean => block.over === undefined || (verdict === "not-convinced" && (held === undefined || held.phase === "finished"));

/**
 * Posts the record of a refused re-review on its pull request, as the code host's `commentOnPull` does. A host without it is said once, and a post that fails is said: the result is in the run's log either way.
 * @param ctx the pool
 * @param url the pull request's address
 * @param comment the record to post
 */
async function commentRefused(ctx: PoolContext, url: string, comment: string): Promise<void> {
  const { codeHost } = ctx;
  if (codeHost.commentOnPull === undefined) return noteNoCommentOnPull(ctx);
  const commented = await attemptAsync(() => codeHost.commentOnPull?.(url, comment));
  if (!commented.ok) log(`${url}: the result of the refused re-review could not be commented on the pull request (${messageOf(commented.error).split("\n")[0]}); it is in the run's log`);
}

/**
 * Say once in the log that the code host cannot comment on a pull request, and mark it said.
 * @param ctx the pool
 */
function noteNoCommentOnPull(ctx: PoolContext): void {
  const { refusedHeads } = ctx;
  if (!refusedHeads.has("no-commentOnPull")) log("the code host cannot comment on a pull request, so a refused re-review is recorded in the run's log alone");
  refusedHeads.add("no-commentOnPull");
}

/** Whether the door refused a verdict of the `reviewer` for `ref` that was written since `since`: the head is then the stand-off's, and no unposted verdict of it (HEY-145). */
export const refusedSince = (reviewer: ReviewerPort, ref: { pr: string; head: string }, since: number): boolean => refusedVerdictOf(reviewer, ref, since) !== null;

/** Whether the door refused a `not convinced` of the `reviewer` for `ref` that was written since `since`: the only refusal the board records over a block at an earlier commit (HEY-250). */
export const refusedNotConvincedSince = (reviewer: ReviewerPort, ref: { pr: string; head: string }, since: number): boolean => refusedVerdictOf(reviewer, ref, since)?.verdict === "not-convinced";

/**
 * The verdict file the door refused, when it was written since the re-review began (`since`) and carries a verdict: its text and its word. Null otherwise. A reviewer's own file that the door never saw (it ended without calling it) is no refusal,
 * so only the door's copy is read.
 * @param reviewer the reviewer whose verdict file is read
 * @param ref the pull request and the head
 * @param ref.pr the pull request's address
 * @param ref.head the commit the re-review looked at
 * @param since when the re-review began
 */
function refusedVerdictOf(reviewer: ReviewerPort, ref: { pr: string; head: string }, since: number): { text: string; verdict: Verdict } | null {
  const file = reviewer.verdictFileOf(ref);
  return file === null || !basename(file).startsWith(REFUSED_PREFIX) ? null : readRefusedVerdict(file, since);
}

/**
 * The verdict in a refused verdict file written since `since`, or null when it is unreadable, too old, or carries none.
 * @param file the refused verdict file
 * @param since when the re-review began
 */
function readRefusedVerdict(file: string, since: number): { text: string; verdict: Verdict } | null {
  try {
    return verdictWrittenSince(file, since);
  } catch {
    return null;
  }
}

/**
 * The verdict in the file when it was written since `since` and carries one, else null.
 * @param file the refused verdict file
 * @param since when the re-review began
 */
function verdictWrittenSince(file: string, since: number): { text: string; verdict: Verdict } | null {
  if (statSync(file).mtimeMs < since) return null;
  const text = readFileSync(file, "utf8");
  const { verdict } = readVerdict(text);
  return verdict === "unrecognised" || verdict === "none" ? null : { text, verdict };
}

/**
 * The verdict that asks a person to decide of the pull request at `url` and the head of `state` (HEY-82), as the pool `ctx` knows it, or null: the reviewer's `needs a decision` review posted there, or the one the door would not post (a second review at an equal patch), as
 * the head's look kept it. An approval of the head ends the question.
 */
export function decisionAskedOf(ctx: PoolContext, url: string, state: ReviewState): string | null {
  const { head, reviews } = state;
  const posted = decisionVerdict(reviews, head)?.body;
  if (posted !== undefined) return posted;
  return reviewVerdict(reviews, head) === "convinced" ? null : ctx.reviewerMemory.looks.get(`${url}@${head}`)?.asked ?? null;
}

/**
 * Routes the open stand-off of a finished run, once for each head (A11-290): a round of the deciding agent when the worker's reply disputes a decision of the plan or the ticket, or the board opened the stand-off itself for a block the worker contested
 * (A11-553), on every machine whether or not `tickets.planner` is set, else a round of the worker, which carries the re-reviewer's reasons. A stand-off the deciding agent has decided goes to the worker, with what it decided, unless it overrode the review: that
 * block was a defect and the re-review is the round that follows. Returns whether a round was queued; the stand-off of a head the pull request has left is not routed (the heads' record settles it).
 * The deciding agent is asked only when the worker's reply disputes a decision, since only it can change one, so a dispute goes to it and nothing else does.
 * @param ctx the pool
 * @param entry the run whose stand-off is routed
 */
export function startStandoffRound(ctx: PoolContext, entry: Entry): boolean {
  const { standoff } = entry;
  if (standoff === undefined || !routableStage(standoff.stage)) return false;
  if (entry.pullHeads?.[standoff.url]?.head !== standoff.head) return false;
  if (standoff.planner?.decision === "overridden") return false;
  const disputed = standoff.stage === "open" ? decisionAtIssue(ctx, entry, standoff) : null;
  const stage = disputed === null ? "worker" : "planner";
  log(`${entry.ticket.key}: ${standoff.url} stayed not convinced at ${standoff.head.slice(0, 8)}; the stand-off goes to ${stage === "planner" ? `the deciding agent (${disputed})` : "the worker"}`);
  update(ctx, (queue) => standoffRound(queue, entry.ticket.key, { stage, feedback: stage === "planner" ? standoffPlannerFeedback(standoff) : standoffWorkerFeedback(standoff), now: ctx.now() }));
  return true;
}

/**
 * Whether a stand-off at this stage can be routed to a round: it is still open, or the planner has decided it and
 * the round has not run yet. PURE.
 * @param stage the stand-off's stage
 * @returns whether the stand-off can be routed
 */
function routableStage(stage: NonNullable<Entry["standoff"]>["stage"]): boolean {
  return stage === "open" || stage === "planned";
}

/**
 * What makes a stand-off a dispute for the deciding agent, in words, or null when it is none (A11-290, A11-553): the worker kept its code and answered a stale block (a stand-off the board opened itself), the ticket's Decisions changed and the re-review, which
 * had them, stayed not convinced (a reviewer that denies a Decision it was given is the deciding agent's to answer at once), or the worker's reply disputes a decision of the plan or the ticket.
 * @param ctx the pool
 * @param entry the run whose stand-off is read
 * @param standoff the stand-off of the run
 */
function decisionAtIssue(ctx: PoolContext, entry: Entry, standoff: NonNullable<Entry["standoff"]>): string | null {
  if (standoff.contested === true) return "the worker contests the review and pushed nothing";
  if (standoff.decisions !== null) return "the ticket's Decisions changed and the re-review stayed not convinced";
  const disputed = disputedDecision(standoff.reply === null ? [] : [standoff.reply], [planDecisions(ctx, entry.ticket.key), decisionsOf(entry.ticket.description)]);
  return disputed === null ? null : `the worker's reply disputes a decision: ${disputed}`;
}

/** What settling a stand-off round decided: the decision it took and whether the ticket's Decisions hold it now, or the words that hand the run to a person because it could not be taken. */
export type StandoffSettled = Readonly<{ decided: Decided } | { refused: string }>;

/**
 * The deciding agent's round ended `reviewed`: its decision is read from the run's folder. An `amended` one first attaches the amended plan (`attachAmended`, which answers null once it is attached, else the words that refuse it); an `overridden` one passes the
 * board's two guards first and is taken as `upheld`, with the guard's words, when either trips (A11-553). The decision is then written into the ticket's Decisions, whichever it is, and the round ends. Answers the decision for the caller to end the run with and record,
 * and whether the ticket holds it, or the refusal.
 * The re-review is left to the sweep: the plan's decisions are in the re-review's brief and its look, so an amended decision is a new answer and the reviewer re-reviews bound by it.
 * @param ctx the pool
 * @param entry the run whose planner round ended
 * @param attachAmended attaches the amended plan, answering null once it is attached or the words that refuse it
 */
export async function settlePlannerRound(ctx: PoolContext, entry: Entry, attachAmended: () => Promise<string | null>): Promise<StandoffSettled> {
  const read = decisionOf(runPlace(ctx, entry).dir);
  if (typeof read === "string") return { refused: read };
  if (read.decision === "amended") {
    const refused = await attachAmended();
    if (refused !== null) return { refused };
  }
  return { decided: await settleDecision(ctx, entry, read) };
}

/**
 * What the deciding agent's round wrote in {@link STANDOFF_DECISION_FILE}, or why it is no decision. An amended one is judged on its plan folder later, when the plan is attached.
 * @param dir the run's folder
 */
function decisionOf(dir: string): PlannerDecision | string {
  const path = join(dir, STANDOFF_DECISION_FILE);
  return existsSync(path) ? parsedDecision(path) : `the planner's round wrote no ${STANDOFF_DECISION_FILE}`;
}

/**
 * The decision the file holds, or why it cannot be read.
 * @param path the decision file
 */
function parsedDecision(path: string): PlannerDecision | string {
  try {
    return parseStandoffDecision(readFileSync(path, "utf8"), path);
  } catch (err) {
    return `${path} cannot be read (${messageOf(err).split("\n")[0]})`;
  }
}

/** The deciding agent's round ended with `decided`: record it on the run, which has finished by now, with whether the ticket's Decisions hold it. `ctx` is the pool and `key` the run's ticket. */
export function recordPlannerDecision(ctx: PoolContext, key: string, decided: Decided): void {
  const planned = (queue: Queue): Queue => plannerDecided(queue, key, { decision: decided.decision, now: ctx.now() });
  update(ctx, (queue) => (decided.recorded ? planned(queue) : decisionUnrecorded(planned(queue), key)));
}

/**
 * The worker's round for the stand-off ended: both routes that apply have ended.
 * @param ctx the pool
 * @param key the run's ticket
 */
export const recordWorkerRoundEnded = (ctx: PoolContext, key: string): void => update(ctx, (queue) => workerRoundEnded(queue, key));
