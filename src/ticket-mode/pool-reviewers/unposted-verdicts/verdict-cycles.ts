// @ts-check
/** What a cycle of attempts at a head's verdict is after: a first review's, or a re-review's. */
import type { ReviewBrief } from "../../../plugins/contracts/reviewer.types.ts";
import { wasRefusedNotConvincedSince } from "../../pool/standoff/pool-standoff.ts";
import { heldBy } from "../../pool/standoff/pool-standoff/rereview-record.ts";
import { canRereviewDecision } from "../../queue/review/queue-rereview.ts";
import type { Repost } from "../../reviewer-port/reviewer-memory-file.types.ts";
import { earlierBlock, isReviewPostedAt } from "../../reviewer-port/reviewer-port.ts";
import { fileWrittenSince, unpostedRereviewOf } from "../pool-rereview-unposted.ts";
import type { UnpostedRereview } from "../pool-rereview-unposted.types.ts";
import { startAgain, startOnLookingAgain } from "../reviewer-start-attempts.ts";
import type { ReviewedHead, StartAnswer } from "../reviewer-start-attempts.types.ts";
import type { FreshStart, VerdictCycle } from "../unposted-verdicts.types.ts";
import { rereviewAgain, rereviewOnAsk } from "./asked-rereview.ts";
import { closeEndedReviewer } from "./ended-pane.ts";
import { answersToKeptAsk } from "./kept-ask.ts";

/** The first review's cycle of a head `on` that was started and is not refused over an earlier block (HEY-250), else null. */
export async function startedCycle(on: ReviewedHead): Promise<VerdictCycle | null> {
  const { ctx: context, reviewer, url, state } = on;
  const key = `${url}@${state.head}`;
  if (!context.reviewerStarted.has(key)) return null;
  const look = context.reviewerMemory.looks.get(key);
  const isRefused = look !== undefined && earlierBlock(state.reviews, state.head) !== null
    && (look.refusedOver !== undefined || await wasRefusedNotConvincedSince(reviewer, { pr: url, head: state.head }, look.at));
  return isRefused ? null : firstReviewCycle(on);
}

/**
 * The cycle of the first review of the head of `on`: any review posted at the head is its verdict. A head whose newest reviewer was briefed with what had answered a review, and has none posted at it (a re-review after a rebase, HEY-250), keeps that
 * brief in its prompt and its fresh start, and an older verdict file, the refused one among them, is not posted for it.
 */
export function firstReviewCycle(on: ReviewedHead): VerdictCycle {
  const { ctx: context, reviewer: port, url, state } = on;
  const [key, ref] = [`${url}@${state.head}`, { pr: url, head: state.head }];
  const { rereview, at = 0 } = context.reviewerMemory.looks.get(key) ?? {};
  return {
    port, url, state, handedOver: async () => false,
    posted: (reviews) => isReviewPostedAt(reviews, state.head),
    fileOf: async () => (rereview === undefined ? port.verdictFileOf(ref) : fileWrittenSince(port, ref, at)),
    startFresh: (how) => startAgain({ ctx: context, port, url, state, ...how, answers: answersToKeptAsk(context, url, key), rereview }),
  };
}

/** Whether the record `repost` belongs to a cycle other than `cycle`, or to one that is over (`cycle` null). PURE. */
export const isAnotherCycles = (repost: Repost | undefined, cycle: VerdictCycle | null): boolean => cycle === null || repost?.since !== cycle.since;

/** The cycle of the re-review of the head of `on` that has posted no verdict (HEY-145), or null when the head is owed none. Its fresh start is a re-review again, briefed with what summoned the first one, and is none of the run's rounds. */
export function rereviewCycle(on: ReviewedHead): VerdictCycle | null {
  const owed = unpostedRereviewOf(on);
  if (owed === null) return null;
  const { reviewer: port, url, state } = on;
  return {
    port, url, state, ...owed,
    startFresh: (how) => startFreshRereview(on, owed, how),
  };
}

/** What a fresh re-review answers while the run's worker is working: it waits (A11-274), so the reviewer never reads a description the worker is still editing. */
const WORKER_AT_WORK: StartAnswer = { refusal: null, tookOver: null, skipped: "working" };

/** Starts the fresh re-review of the head of `on` that stands in for `owed`, unless it is to wait; `how` is what the cycle asks of the start. A first attempt (`isStillEnded` given) closes no pane: it comes after 25 s of quiet, and the feedback sweep closes one once `settled` confirms it ended. */
async function startFreshRereview(on: ReviewedHead, owed: UnpostedRereview, how: FreshStart): Promise<StartAnswer> {
  const { ctx: context, reviewer, url, state } = on;
  const held = heldBy(context, url);
  const { counts, ...look } = how;
  const started = held === undefined || canRereviewDecision(held) ? await startOnLookingAgain(on, { posted: owed.posted, ...look }, () => rereviewInPlace({ ...on, fresh: { counts } }, owed.answered))
    : WORKER_AT_WORK;
  const isForSweepToClose = how.isStillEnded !== undefined;
  const isDoneWith = started === WORKER_AT_WORK || isLeavingPaneIdle(started);
  if (isDoneWith && !isForSweepToClose) await closeEndedReviewer(context, reviewer, { pr: url, head: state.head });
  return started;
}

/** The re-review of the head of `on` again: with what had `answered` the review when the look kept it, else as one asked for by hand. */
const rereviewInPlace = (on: ReviewedHead, answered: ReviewBrief["rereview"]): Promise<StartAnswer> => (answered === undefined ? rereviewOnAsk(on) : rereviewAgain(on, answered));

/**
 * Whether the answer of a fresh start leaves the ended reviewer's pane with nothing more asked of it: it would hold the host's room, and keep a re-review of a new answer from starting. A `working` one is the reviewer itself,
 * heard again at the last look, which is left alone (HEY-550). PURE.
 * @param given the answer of the fresh start
 * @param given.refusal why the start was refused, null when it was not
 * @param given.skipped why no reviewer was started, when none was
 */
const isLeavingPaneIdle = ({ refusal, skipped }: StartAnswer): boolean => refusal !== null || skipped === "fit" || skipped === "paperwork";

/** What a repost record carries to say whose it is (HEY-145), from the `since` of its cycle: nothing for a first review's. PURE. */
export const ownerOf = ({ since }: VerdictCycle): Pick<Repost, "since"> => (since === undefined ? {} : { since });
