/**
 * The board's look at a pull request's paperwork before a reviewer of it starts (HEY-375). A miss is kept as a blocked review (HEY-275), with the body it was read from, so the head gets no reviewer, its worker one round and a session an item until the head, the body or the release that read it changes.
 * What cannot be read never blocks.
 */
import { attempt } from "../../lib/attempt.ts";
import type { ReviewState } from "../../plugins/contracts/code-host/review.types.ts";
import { isSettledPull } from "../../pulls/pr-state/settled-pull.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log, messageOf } from "../pool/pool-state.ts";
import { heldBy } from "../pool/standoff/pool-standoff/rereview-record.ts";
import { toolPinOf } from "../pool-prepare/pool-pin.ts";
import { bodyDigest } from "../pool-reviewers/body-digest.ts";
import type { Blocked, Repost } from "../reviewer-port/reviewer-memory-file.types.ts";
import { isReviewerAuthor } from "../reviewer-port/reviewer-port.ts";
import type { PaperworkAnswer, PaperworkReader } from "./command-read.types.ts";
import type { JudgedHead, Look } from "./gate.types.ts";
import { isHeld } from "./holds.ts";
import { missEntries, missList, piecesWords } from "./list.ts";
import { appendSendBack, kindOfReview, loadSendBacks, reasonOfReview, sendBackKey } from "./send-backs.ts";
import type { SendBack } from "./send-backs.types.ts";

const CLEARED = new WeakMap<PoolContext, Set<string>>();
const KEPT = new WeakMap<PoolContext, Set<string>>();

const digestOf = (state: ReviewState): string => bodyDigest(String(state.view.body ?? ""));

/** Whether `blocked` is a paperwork block read from a body the pull request of `state` no longer has, or made by another release than `context` runs, so the head is to be checked again. */
export const isStaleHold = (context: PoolContext, blocked: Blocked, state: ReviewState): boolean =>
  blocked.misses !== undefined && (blocked.body !== digestOf(state) || blocked.release !== releaseOf(context));

/** The release of the tool `context` runs: its version, else its folder. */
function releaseOf(context: PoolContext): string {
  const { toolRoot, toolVersion = toolRoot } = toolPinOf(context);
  return toolVersion;
}

/**
 * The list of what the pull request's paperwork is missing at this head, which holds its reviewer back, or null when nothing holds it. An unchanged head and body are read once by each release. A merged or closed pull request is held for nothing, an earlier block included (HEY-543).
 * @param look the pool, the pull request, its state at the head, and how the pool writes its reviewer memory
 */
export async function paperworkHold(look: Look): Promise<string | null> {
  const { ctx, url, state } = look;
  const key = `${url}@${state.head}`;
  if (isSettledPull(state.view.state)) return lift(look, key);
  const blocked = ctx.reviewerReposts.get(key)?.blocked;
  if (blocked !== undefined && !isStaleHold(ctx, blocked, state)) return standingHold(url, blocked);
  const cleared = clearedOf(ctx);
  const seenAs = `${key} ${digestOf(state)}`;
  const reader = ctx.deps.paperwork;
  if (reader === undefined || cleared.has(seenAs)) return lift(look, key);
  return judge(look, await answerOf(look, reader), { key, seenAs, cleared });
}

/** The list a standing block of `url` holds in its `misses`, null for a block the reviewer wrote itself. PURE. */
const standingHold = (url: string, { misses }: Blocked): string | null => (misses === undefined ? null : missList(url, misses));

/**
 * The head and body pairs of `context` found with nothing missing.
 * @param context the pool
 */
function clearedOf(context: PoolContext): Set<string> {
  const cleared = CLEARED.get(context) ?? new Set<string>();
  CLEARED.set(context, cleared);
  return cleared;
}

async function answerOf({ ctx, url }: Look, reader: PaperworkReader): Promise<PaperworkAnswer> {
  try {
    return await reader(url, heldBy(ctx, url)?.ticket.key ?? null);
  } catch (error) {
    return { unread: messageOf(error) };
  }
}

/** What the `answer` of a read makes of the head `key` of `look`: held for its misses, else let go, and `seenAs` added to `cleared` when nothing is missing. A settled answer is not added, since a closed pull request can be reopened at the same head and body. */
function judge(look: Look, answer: PaperworkAnswer, { key, seenAs, cleared }: JudgedHead): string | null {
  if ("unread" in answer) return unreadHead(look, key, answer.unread);
  if (answer.isSettled || answer.head !== look.state.head) return lift(look, key);
  if (answer.misses.length > 0) return hold(look, key, missEntries(answer.misses));
  cleared.add(seenAs);
  return lift(look, key);
}

/** Says `why` the paperwork of `look` was not read. A hold at the head `key` read from the description it still has stands, whichever release made it; else nothing is held. */
function unreadHead(look: Look, key: string, why: string): string | null {
  const { ctx, url, state } = look;
  const blocked = ctx.reviewerReposts.get(key)?.blocked;
  const standing = blocked?.body === digestOf(state) ? standingHold(url, blocked) : null;
  log(`${url}: its paperwork could not be read (${why}), so ${standing === null ? "its reviewer is not held back" : "the hold read before stands"}`);
  return standing ?? lift(look, key);
}

/** Takes an earlier paperwork block of `look` off the head `key`. The time its worker was asked stays, so a head asks for one round. */
function lift(look: Look, key: string): null {
  const { ctx, remember } = look;
  const repost = ctx.reviewerReposts.get(key);
  if (repost?.blocked?.misses === undefined) return null;
  const { blocked, ...rest } = repost;
  ctx.reviewerReposts.set(key, blocked.asked === undefined ? rest : { ...rest, asked: blocked.asked });
  remember();
  return null;
}

/** Keeps `misses` as the block of the head `key` of `look`, records that the head was held, and answers the list. */
function hold(look: Look, key: string, misses: string[]): string {
  const { ctx, url, state, remember } = look;
  const repost = ctx.reviewerReposts.get(key) ?? { attempts: 0 };
  ctx.reviewerReposts.set(key, { ...repost, blocked: blockOf(look, misses, repost) });
  remember();
  keep(ctx, { at: ctx.now(), url, head: state.head, kind: "held" });
  const list = missList(url, misses);
  log(`no reviewer started at ${state.head.slice(0, 8)}: ${list} level=info`);
  return list;
}

/** The blocked review a head with `misses` is kept as: since when (the start of the hold `repost` already has, else the time of `ctx`), the digest of the body of `state`, the release that read it, and when its worker was asked if it was. */
function blockOf({ ctx, state }: Look, misses: string[], repost: Repost): Blocked {
  const asked = repost.blocked?.asked ?? repost.asked;
  const since = isHeld(repost) ? repost.blocked.at : ctx.now();
  const reason = `${piecesWords(misses.length)} of paperwork missing`;
  return { fault: "acceptance", command: "ticket:paperwork", reason, at: since, misses, body: digestOf(state), release: releaseOf(ctx), ...(asked !== undefined && { asked }) };
}

/**
 * Keeps `record` once, however often the sweep of `context` sees it, a restart of the board included. A failure to write is logged, since counting never stops a review.
 * @param context the pool
 * @param record the send-back to keep
 */
function keep(context: PoolContext, record: SendBack): void {
  const kept = attempt(() => keepOnce(context, record));
  if (!kept.ok) log(`${record.url}: its send-back could not be recorded (${messageOf(kept.error)})`);
}

function keepOnce(context: PoolContext, record: SendBack): void {
  const kept = KEPT.get(context) ?? new Set(loadSendBacks(context.settings.stateDir).map(sendBackKey));
  KEPT.set(context, kept);
  if (kept.has(sendBackKey(record))) return;
  appendSendBack(context.settings.stateDir, record);
  kept.add(sendBackKey(record));
}

/**
 * Records each review of the reviewer's that asks for changes, with the kind its body names.
 * @param context the pool
 * @param url the pull request's address
 * @param reviews the reviews on it
 */
export function recordSendBacks(context: PoolContext, url: string, reviews: ReviewState["reviews"]): void {
  for (const review of reviews) {
    if (review.state !== "CHANGES_REQUESTED" || !isReviewerAuthor(review.author)) continue;
    keep(context, { at: review.at, url, head: review.commit, ...kindOfReview(review.body ?? ""), ...reasonOfReview(review.body ?? "") });
  }
}
