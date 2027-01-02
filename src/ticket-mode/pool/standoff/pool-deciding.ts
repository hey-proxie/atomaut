import { attemptAsync } from "../../../lib/attempt.ts";
import type { Reply } from "../../../plugins/contracts/code-host/review.types.ts";
import { contestedBlocks } from "../../board-view/pull-reviews/stale-block.ts";
import { withDecision } from "../../decisions/answer-decision.ts";
import { boardRecordsOf, isSameApartFromRecords } from "../../decisions/board-records.ts";
import { recordDecision } from "../../decisions/decision-route.ts";
import type { Entry, Queue } from "../../queue/queue-entries-and-outcomes.ts";
import { contestOpened, decisionRecorded } from "../../queue/review/queue-standoff.ts";
import type { Decided, PlannerDecision } from "../../queue/review/queue-standoff.types.ts";
import { clearDecisionsPending } from "../../queue/rounds/queue-decisions.ts";
import { moveBriefing, recordAnswer } from "../../queue/ticket-reads/queue-answer.ts";
import type { ReviewState } from "../../reviewer-port/reviewer-port.ts";
import { isReviewerAuthor, replyAuthorsOf } from "../../reviewer-port/reviewer-port.ts";
import { overrideRefusal } from "../../round-limits/standoff-override.ts";
import { isBoardsOwnComment, standoffDecisionText } from "../../round-limits/standoff-words.ts";
import { ticketReadOf } from "../../ticket-source/ticket-read.ts";
import { dateOf } from "../pool-answer.ts";
import type { PoolContext } from "../pool-context.types.ts";
import { log, update } from "../pool-state.ts";
import type { GivenReview, RefusedBody, WrittenDecision } from "./pool-deciding.types.ts";

/** The most of the worker's replies a stand-off keeps, in characters. */
export const REPLIES_KEPT = 6000;

/** The name the board writes the deciding agent's decisions under in the ticket's Decisions. */
const DECIDING_AGENT = "the deciding agent";

/**
 * The deciding agent's round on `entry` took `read` (A11-553): an override passes the board's two guards first (`guarded`), and the decision the board lets stand is written into the ticket's Decisions, whichever it is. Answers that decision and whether the ticket holds it now.
 * The guards are checked here and not only asked of the agent, so a security finding and a red check are never overridden. `context` is the pool.
 */
export async function settleDecision(context: PoolContext, entry: Entry, read: PlannerDecision): Promise<Decided> {
  const decision = read.decision === "overridden" ? guarded(context, entry, read) : read;
  return { decision, recorded: await wasStandoffDecisionWritten(context, entry, decision) };
}

/** The decision `read`, an override of the review on `entry`'s stand-off, as the board lets it stand: refused as `upheld`, with the guard's words, when the review names a security finding or a required check at the head is not green. `context` is the pool. */
function guarded(context: PoolContext, entry: Entry, read: PlannerDecision): PlannerDecision {
  const { standoff } = entry;
  if (standoff === undefined) return read;
  const pull = context.pullReads.get(standoff.url);
  const red = entry.pullHeads?.[standoff.url]?.red ?? [];
  const checks = pull === undefined ? { unreadable: "the board has not read the pull request's checks" } : { head: pull.head, settled: pull.settled, red };
  const refusal = overrideRefusal({ texts: [standoff.review, standoff.reasons], head: standoff.head, checks });
  if (refusal === null) return read;
  log(`${entry.ticket.key}: the deciding agent's override of ${standoff.url} at ${standoff.head.slice(0, 8)} is refused and recorded as upheld: ${refusal}`);
  return { decision: "upheld", reason: `The override was refused by the board: ${refusal}. The deciding agent's own reason was: ${read.reason}` };
}

/**
 * The decision `decision` written into the ticket's Decisions of `entry`'s run under `## Decisions (the deciding agent, <date>)`, through the route a person's decision takes: it holds the ticket's Decisions lock, and the entry is the one shape `decisionsOf` reads. The run's own
 * copy of the ticket moves on with the write, so the reviewer's re-review is briefed with the Decision. Answers whether the ticket holds it: a write the tracker refuses, or defers because another write holds the Decisions, is said and answers false, and `writeUnrecordedDecision`
 * writes it again on the next watch. `context` is the pool.
 */
async function wasStandoffDecisionWritten(context: PoolContext, entry: Entry, decision: PlannerDecision): Promise<boolean> {
  const { standoff } = entry;
  if (standoff === undefined) return false;
  const before = await attemptAsync(() => context.source.read(entry.ticket.key));
  const text = standoffDecisionText(standoff, decision);
  const [status, body] = await recordDecision({ source: context.source, now: context.now }, entry.ticket.key, { text, who: DECIDING_AGENT });
  if (status !== 200) return wasWriteRefused(entry, status, body);
  await moveRunCopy(context, entry, { before: before.ok ? before.value?.description : undefined, text });
  return true;
}

/** Says that the decision of `entry`'s stand-off was not written (`status`, with the route's answer `body`) and answers false: the board writes it again on its next watch. */
function wasWriteRefused(entry: Entry, status: number, body: unknown): false {
  const why = String((body as RefusedBody | null)?.error ?? "no reason").split("\n", 1)[0];
  log(`${entry.ticket.key}: the deciding agent's decision for ${entry.standoff?.url} could not be written into the ticket's Decisions (${status}: ${why}); the board writes it again on its next watch`);
  return false;
}

/**
 * The run's copy of its ticket moves on with a Decision the board wrote, as an answer's does: the run is briefed against the text that holds it, so the re-review is bound by it, and a run briefed with the text `written.before`
 * the write is briefed with the one after it, which the board's round for a change of the Decisions would otherwise answer a second time, and a mark a refresh left while the Decision was being written goes (HEY-380). `written` is that text `before`, undefined when it could not be read, and the Decision's `text`. `context` is the pool and `entry` the run.
 */
async function moveRunCopy(context: PoolContext, entry: Entry, written: Readonly<WrittenDecision>): Promise<void> {
  const key = entry.ticket.key;
  const fresh = await attemptAsync(() => context.source.read(key));
  if (!fresh.ok || fresh.value === null) return;
  const read = ticketReadOf({ description: fresh.value.description, updatedAt: fresh.value.updatedAt }, context.now());
  const isBriefed = isBriefedUpTo(context, entry, written);
  const moved = (queue: Queue): Queue => clearDecisionsPending(moveBriefing(recordAnswer(queue, key, read), key, read), key, context.now());
  const move = (queue: Queue): Queue => (isBriefed ? moved(queue) : recordAnswer(queue, key, read));
  update(context, move);
}

/**
 * Whether the run `entry` was briefed with the ticket's text `written.before` the Decision `written.text`: that text, or, for a write made again because the first could not be confirmed (HEY-207), that text with the Decision already in it. `before` and `text` are those of `written`, and `context` is the pool.
 */
function isBriefedUpTo(context: PoolContext, entry: Entry, { before, text }: Readonly<WrittenDecision>): boolean {
  const briefed = entry.briefedAgainst;
  if (before === undefined || briefed === undefined) return false;
  const withIt = withDecision(briefed.description, { text: text.trim(), who: DECIDING_AGENT, date: dateOf(context.now()) }).description;
  return [briefed.description, withIt].some((text) => isSameApartFromRecords(text, before, boardRecordsOf(context.store.get(), entry.ticket.key)));
}

/**
 * What the watch does about a finished run's stand-off before it routes it (A11-553): a stale block the worker answered with a reply and no push opens a stand-off of its own (`openContestedStandoff`), before the run is flagged for a person, and a decision the ticket does not
 * hold yet is written again (`writeUnrecordedDecision`). `context` is the pool and `entry` the run.
 */
export async function prepareStandoff(context: PoolContext, entry: Entry): Promise<void> {
  await writeUnrecordedDecision(context, entry);
  await openContestedStandoff(context, entry);
}

/** The deciding agent's decision of `entry`'s stand-off that the tracker would not take is written again, on each watch, until the ticket holds it. A decision already held, or none made, does nothing. `context` is the pool. */
async function writeUnrecordedDecision(context: PoolContext, entry: Entry): Promise<void> {
  const { standoff } = entry;
  if (standoff?.recorded !== false || standoff.planner === undefined) return;
  if (await wasStandoffDecisionWritten(context, entry, standoff.planner)) update(context, (queue) => decisionRecorded(queue, entry.ticket.key, context.now()));
}

/**
 * A STALE BLOCK THE WORKER ANSWERED WITH A REPLY AND NO PUSH IS A STAND-OFF. The board asked the worker to answer a block that stood past the limit (A11-352), the worker replied and pushed nothing, and the block stands at the same head: the worker kept its code, so it either disputes a
 * decision or says the review is wrong, and only the deciding agent settles either (A11-534 reached the chairman this way). The board reads the worker's replies since the block, opens the stand-off for the head with `contested`, and the next route sends it to the deciding agent at once.
 * A block the reviewer asks a decision over (HEY-82) is a person's to settle, and is not contested. With no reply, replies that cannot be read, or a block whose text is not the reviewer's own and cannot be read (a person's block, or a host that gave none), nothing is opened and the run reads Needs you as before: the deciding agent is never asked to settle a review nobody could read. A head that holds a stand-off is not contested again. `context` is the pool and `entry` the run.
 */
async function openContestedStandoff(context: PoolContext, entry: Entry): Promise<void> {
  const [block] = contestedBlocks(entry, context.now());
  const since = block === undefined ? undefined : entry.pullHeads?.[block.url]?.blockedSince;
  if (block === undefined || since === undefined || context.pullReads.get(block.url)?.decision !== undefined) return;
  const replies = await repliesSince(context, block.url, since);
  const review = replies === null || replies.length === 0 ? null : await reviewTextOf(context, block.url);
  if (replies === null || review === null) return;
  const reply = replies.map(({ text }) => text.trim()).join("\n\n").slice(-REPLIES_KEPT);
  log(`${entry.ticket.key}: the worker answered the block on ${block.url} at ${block.head.slice(0, 8)} with a reply and no push; the board opens a stand-off for the deciding agent`);
  update(context, (queue) => contestOpened(queue, entry.ticket.key, { url: block.url, head: block.head, review, reply, at: context.now() }));
}

/** The text of the reviewer's block on the pull request `url` as the host gives it, or null when it could not be read or is not the reviewer's own. `context` is the pool. */
async function reviewTextOf(context: PoolContext, url: string): Promise<string | null> {
  const state = await attemptAsync(() => context.codeHost.readReviewState(url));
  return state.ok && state.value !== null ? blockTextOf(state.value) : null;
}

/** The worker's own replies on the pull request `url` since `since`, or null when they could not be read (null is never "no reply"). The board's own record of a refused re-review is no reply. `context` is the pool. */
async function repliesSince(context: PoolContext, url: string, since: number): Promise<readonly Reply[] | null> {
  const { codeHost, ownLogin } = context;
  if (typeof codeHost.readReplies !== "function") return null;
  ownLogin.value ??= await codeHost.readOwnLogin();
  const login = ownLogin.value;
  if (login === null) return null;
  const read = await attemptAsync(() => codeHost.readReplies(url, { since, authors: replyAuthorsOf(login) }));
  return read.ok && read.value !== null ? read.value.filter(({ text }) => !isBoardsOwnComment(text)) : null;
}

/** The text of the reviewer's newest block in the pull request `state` as the host gave it (its `view.reviews`, the gate's read), or null when the read carries none. */
export function blockTextOf(state: ReviewState): string | null {
  const reviews: unknown = state.view.reviews;
  if (!Array.isArray(reviews)) return null;
  const mine = reviews.filter((review: GivenReview) => review?.state === "CHANGES_REQUESTED" && isReviewerAuthor(String(review?.author?.login ?? review?.author ?? "")));
  const body: unknown = mine.at(-1)?.body;
  return typeof body === "string" && body.trim() !== "" ? body.trim() : null;
}
