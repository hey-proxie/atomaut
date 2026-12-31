// @ts-check
/**
 * Retires the pull request's reviewer, and starts one as a sweep does.
 *
 * THE POOL'S OWN START (`startFor`), so the reviewer is told what a sweep's is, and the head is recorded before the start and un-recorded when it is refused. It runs under the sweeps' one-look-at-a-time hold, so a sweep and a
 * person never start a reviewer each. A head that is approved is left alone, restart or not: nothing is retired for it. So is one with changes requested, unless the ticket's Decisions (HEY-207, below) or the pull request body (HEY-363) changed since its review.
 */
import { attempt, messageOf } from "../../../lib/attempt.ts";
import { log } from "../../pool/pool-state.ts";
import type { ReviewState } from "../../reviewer-port/reviewer-port.ts";
import { startedWords } from "../../reviewer-port/started-words.ts";
import { isStalled, writeStall } from "../../reviewer-stall/record.ts";
import { retireReviewerAndScopes } from "../end-reviewer.ts";
import type { Ask, HandReview } from "../pool-review-by-hand.types.ts";
import { startFor } from "../reviewer-look/first-start.ts";
import { showStartRefusals } from "../reviewer-look/refusal-card.ts";
import { paperworkHoldOf } from "../reviewer-start-attempts/head-holds.ts";
import { rereviewAgain, rereviewOnAsk } from "../unposted-verdicts/asked-rereview.ts";
import { alreadyOn, HandReviewRefusalError, refusedStart, shortOf } from "./hand-refusal.ts";
import { isStartable, notGreenWords } from "./head-gate.ts";
import type { Asked } from "./retire-and-start.types.ts";

/**
 * Retire the pull request's reviewer, a stalled one (HEY-260), or one whose turn a restart ended (`turnLost`, HEY-550), although herdr calls it working. A person's restart of a stalled one gives the reviewer started next its own continues and replacement, on the fallback model. THROWS {@link HandReviewRefusalError} when the reviewer does not allow it.
 *
 * @param ask the pool, reviewer and pull request
 * @param head the pull request's head
 */
export async function retireReviewer(ask: Ask, head: string): Promise<void> {
  const { stateDir: stateDirectory } = ask.ctx.settings;
  const key = `${ask.url}@${head}`;
  const read = attempt(() => isStalled(stateDirectory, key));
  const stalled = read.ok && read.value;
  const how = stalled || ask.turnLost === true ? { stalled: true as const } : undefined;
  const retired = await retireReviewerAndScopes(ask.ctx, ask.reviewer, { pr: ask.url, how });
  const unread = read.ok ? "" : `; whether it is stalled cannot be read: ${messageOf(read.error)}`;
  if ("refusal" in retired) throw new HandReviewRefusalError(409, `not restarted, and nothing was forgotten: ${retired.refusal}${unread}`);
  if (retired.report !== null) log(retired.report);
  if (stalled && ask.byBoard !== true) await writeStall(stateDirectory, key, { fallback: true });
}

/**
 * The review state once a reviewer is retired, read afresh: a retire can outlast what the read before it is good for, and the head can have moved. THROWS {@link HandReviewRefusalError} when the head is now one no sweep would start.
 *
 * @param ask the pool and pull request
 * @param before what was read before the retire, used when the code host does not answer
 */
export async function stateAfterRetire(ask: Ask, before: ReviewState): Promise<ReviewState> {
  const { ctx: context, url } = ask;
  const state = await context.codeHost.readReviewState(url, { fresh: true }) ?? before;
  if (await isStartable(context, url, state)) return state;
  throw refusedStart(`review ${url} at ${shortOf(state.head)}`, "restart", notGreenWords(state));
}

/** What the answer says before the start's own words, by what was asked. */
const SAID_FIRST: Readonly<Record<Asked, string>> = { start: "", restart: "restarted: ", "restart-decision": "restarted: re-review of the request for a decision: ", "restart-block": "restarted: re-review of the block: " };

/**
 * Start the reviewer for the head as a sweep does, record it in the board's log, and say what started. A start with no label is one that found a reviewer herdr already lists for the head, and took it as its own.
 *
 * @param ask the pool, reviewer and pull request
 * @param state what the code host says of it
 * @param asked whether a reviewer was retired for this start, and what kind of review is started
 */
export async function startNow(ask: Ask, state: ReviewState, asked: Asked): Promise<HandReview> {
  const [{ ctx: context, url }, named] = [ask, `review ${ask.url} at ${shortOf(state.head)}`];
  const started = await startKind(ask, state, asked);
  showStartRefusals(context, url);
  const refusal = started.skipped === "paperwork" ? await paperworkHoldOf(context, url, state) : started.refusal;
  if (refusal !== null) throw refusedStart(named, asked, refusal);
  if (started.label === undefined) return { said: started.skipped === "fit" ? unfitWords(named, asked) : alreadyOn(url, state.head) };
  const isRestarted = asked !== "start";
  log(`operator: ${named}: ${isRestarted ? `restarted: retired the reviewer and started ${started.label}` : `started ${started.label}`}`);
  const words = startedWords({ label: started.label, tookOver: started.tookOver ?? undefined, unclaimed: started.unclaimed }, url, state.head);
  return { said: `${SAID_FIRST[asked]}${words}` };
}

/** What is answered for `named` when the host has no room for the review `asked` for (HEY-143): the board starts it once it fits, a re-review that replaces a retired reviewer included. PURE. */
function unfitWords(named: string, asked: Asked): string {
  const retired = asked === "start" ? "" : "the old reviewer was retired, and ";
  return `${named}: ${retired}no reviewer was started, since the host cannot take one now; the board starts it once it fits (board_status says why)`;
}

/**
 * The start itself: a re-review of the review the head has, or a first review, which the board's own restart counts as a restart in the reviewer figures (A11-519).
 *
 * @param ask the pool, reviewer and pull request
 * @param state what the code host says of it
 * @param asked what was asked
 */
async function startKind(ask: Ask, state: ReviewState, asked: Asked): ReturnType<typeof startFor> {
  const { ctx: context, reviewer, url, byBoard, summoned } = ask;
  if (asked !== "restart-decision" && asked !== "restart-block") return startFor(context, reviewer, { url, state, how: byBoard === true ? { restarts: true } : {} });
  return summoned === undefined ? rereviewOnAsk({ ...ask, state }) : rereviewAgain({ ...ask, state }, summoned);
}
