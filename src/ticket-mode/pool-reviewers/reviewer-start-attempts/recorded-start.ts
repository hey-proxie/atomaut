// @ts-check
/** The one start of a reviewer for a head: recorded before it is made, rolled back when it is refused. */
import { herdrStartRefusalReason } from "../../../agents/herdr-agents.ts";
import type { StartHow } from "../../../plugins/contracts/reviewer.types.ts";
import { errorLine } from "../../failure-alerts/error-line.ts";
import { holdingClaim } from "../../host-pressure/pool-fit.ts";
import { claimWaitsHeardBy,NEXT_TRY_WORDS } from "../../outside-calls/claim-retry.ts";
import type { PoolContext } from "../../pool/pool-context.types.ts";
import { log } from "../../pool/pool-state.ts";
import { heldBy } from "../../pool/standoff/pool-standoff/rereview-record.ts";
import type { ReviewerPort,ReviewState } from "../../reviewer-port/reviewer-port.ts";
import { recordStart } from "../../reviewer-port/reviewer-restarts.ts";
import { isStartingOnFallback } from "../../reviewer-stall/record.ts";
import { endLeftOf, listReviewerScopes } from "../../run-scope/end-reviewer-scopes.ts";
import { runUnitName } from "../../run-scope/scope.ts";
import { reviewerUnits } from "../end-reviewer.ts";
import type { NoRestart, StartAnswer } from "../reviewer-start-attempts.types.ts";
import { reviewerKeys, reviewerWait,reviewLabel } from "./fit-wait.ts";
import { paperworkHoldOf } from "./head-holds.ts";
import { rememberReviewers } from "./memory-file.ts";
import type { CleanStartRequest, EndingStart, GreenGapRequest, KeptStart, NextTry, RefusedStartRequest, StartAnswerRequest, StartWithRequest, UnclaimedPart } from "./recorded-start.types.ts";
import { recordedStartOf } from "./start-look.ts";

const withUnclaimed = (reason: string | undefined): UnclaimedPart => (reason === undefined ? {} : { unclaimed: reason });

/** How soon after the required checks go green a head with no review is to have its reviewer started (A11-306): the idle gaps of 9 to 22 minutes between a green head and a review were measured on 2026-10-26. */
export const REVIEW_START_LIMIT_MS = 2 * 60_000;

/**
 * Starts the reviewer for `url` at `head` (A11-119's one start path, and A11-156's re-review by the same path). Recorded BEFORE the start, so an instance stopped while the reviewer starts never
 * starts it again for this head; a refusal un-records it. A first review adopts one herdr already lists for this head, where a re-review has none to adopt. The port claims the head for
 * this instance first (A11-149), so a head another instance holds is refused here. A refusal is said once per `url@head`, so a sweep every few minutes does
 * not repeat it for a pull request that stays red. Each start that went ahead is counted for the restart figure, a restart when `kind` says so (A11-519), and written with the memory, so a restart of the board keeps the hour's count.
 * A reviewer herdr already lists for the head is adopted, and takes nothing more of the host; one to be started waits until it fits it, and is then not recorded as started (HEY-143). `context` is the pool and `reviewer` the port it starts it for.
 * A refusal is counted before the memory is written, so a restart keeps the count. `state` gives the head, and a head whose paperwork is incomplete starts none (HEY-375).
 */
export async function startWith({ ctx: context, reviewer, url, state, kind }: StartWithRequest): Promise<StartAnswer> {
  const [{ head }, key] = [state, `${url}@${state.head}`];
  const dropped = kind.droppedKey(key);
  const adopted = kind.adopts && await reviewer.live({ pr: url, head });
  const skipped = adopted ? null : await startSkipOf(context, url, state);
  if (skipped !== null) return { refusal: null, tookOver: null, skipped };
  const { recordedBefore, earlierLook } = recordedStartOf(context, { url, head, kind, adopted });
  context.reviewerDropped.delete(dropped);
  rememberReviewers(context);
  const started = adopted ? "adopted" : await startEndingEarlier({ ctx: context, reviewer, url, head, brief: kind.brief });
  return answerOfStart(context, { url, head, kind, started, recordedBefore, earlierLook });
}

/**
 * Starts, through `reviewer` on the pool `context`, the reviewer of `url` at `head` with `brief`, and once it went ahead, ends what the reviewer it replaced left running (HEY-559), since the port closes an earlier head's pane
 * inside the start. The scopes are listed before the start, so the new reviewer's is not among them.
 */
async function startEndingEarlier({ ctx: context, reviewer, url, head, brief }: EndingStart): ReturnType<ReviewerPort["start"]> {
  const earlier = await listReviewerScopes(context, reviewerUnits(context, { reviewer, pr: url }));
  const started = await holdingClaim(context, reviewLabel(url), () => reviewer.start({ pr: url, head }, brief, ...howOf(context, url, `${url}@${head}`)));
  if (!("refusal" in started)) await endLeftOf(context, earlier);
  return started;
}

/** Why no reviewer is to be started on `context` for the head of `state` of `url`: its paperwork is incomplete, or it does not fit the host yet; null when one is. */
async function startSkipOf(context: PoolContext, url: string, state: ReviewState): Promise<NoRestart | null> {
  if (await paperworkHoldOf(context, url, state) !== null) return "paperwork";
  return reviewerWait(context, url, state.head) === null ? null : "fit";
}

function answerOfStart(context: PoolContext, { url, head, kind, started, recordedBefore, earlierLook }: StartAnswerRequest): StartAnswer {
  const key = `${url}@${head}`;
  const refusal = started !== "adopted" && "refusal" in started ? started.refusal : null;
  const counted = kind.counts && shouldCountStartRefusal(context, key, refusal);
  if (started === "adopted") {
    if (counted) rememberReviewers(context);
    return { refusal: null, tookOver: null };
  }
  if (!("refusal" in started)) return startedCleanOf(context, { url, head, started, kind });
  return refusedStartOf(context, { url, head, kind, started, recordedBefore, earlierLook });
}

/** How the reviewer of the head `key` of `url`, in the pool `context`, is started (contract 2.4 and 2.6), as the arguments after its brief: none when it starts as usual and no sweep listens for its claim's wait (HEY-337). */
function howOf(context: PoolContext, url: string, key: string): [] | [StartHow] {
  const claimWaits = claimWaitsHeardBy(context, url);
  const how: StartHow = { ...(isStartingOnFallback(context.settings.stateDir, key) && { fallback: true as const }), ...(claimWaits !== undefined && { claimWaits }) };
  return Object.keys(how).length === 0 ? [] : [how];
}

/**
 * What a start of `head` of `url` the port started with no refusal records in the pool `context`, and the answer the look carries: why the reviewer has no claim,
 * kept with the start so the board keeps saying so across a restart (A11-172), the head its seat's reviewer was started for, the seat's keys on the fit,
 * the line the start said, the green gap a fresh head's start asks for, and the taken-over claim (A11-149). `kind` says what was started and how, and
 * `started` is what the port answered for it. The port recorded the head its seat's reviewer was started for, and it is written now, so a restart reads that reviewer as live.
 */
function startedCleanOf(context: PoolContext, { url, head, started, kind }: CleanStartRequest): StartAnswer {
  const key = `${url}@${head}`;
  if (started.unclaimed === undefined) context.reviewerMemory.unclaimed.delete(key);
  else context.reviewerMemory.unclaimed.set(key, started.unclaimed);
  keepStart(context, { key, seat: started.label, restart: kind.restarts === true });
  context.fit.reviewerKeys.set(runUnitName(started.label), reviewerKeys(context, url));
  rememberReviewers(context);
  log(`${url}: started ${started.label} ${kind.says} ${head.slice(0, 8)}`);
  if (kind.recorded === context.reviewerStarted) sayGreenGap(context, { url, head, key });
  if (started.tookOver !== undefined) log(`${url}: ${started.tookOver}`);
  return { refusal: null, tookOver: started.tookOver ?? null, label: started.label, ...withUnclaimed(started.unclaimed) };
}

/** Counts the start of `key` in `context`, a restart when `restart` says so, and keeps with its look the `seat` its reviewer was started in, so its review is still counted once the seat is given up (HEY-341). */
function keepStart(context: PoolContext, { key, seat, restart }: KeptStart): void {
  recordStart(context.reviewerMemory.starts, { key, at: context.now(), restart });
  const { looks } = context.reviewerMemory;
  const look = looks.get(key);
  if (look !== undefined) looks.set(key, { ...look, seat });
}

/**
 * What a start of `head` of `url` the port refused says and rolls back in the pool `context`: what an earlier start recorded is put back when this one is
 * refused, so the body it saw is still the one a later look compares with, and the refusal is said once per `url@head`, so a sweep every few minutes does
 * not repeat it for a pull request that stays red (A11-149). `kind` says what was started and how, `started` is the refusal the port answered, and
 * `recordedBefore` and `earlierLook` are what the start recorded before it was refused.
 */
function refusedStartOf(context: PoolContext, { url, head, kind, started, recordedBefore, earlierLook }: RefusedStartRequest): StartAnswer {
  const { refusedHeads, reviewerDropped } = context;
  const { looks } = context.reviewerMemory;
  const key = `${url}@${head}`;
  const dropped = kind.droppedKey(key);
  if (!recordedBefore) { kind.recorded.delete(key); reviewerDropped.add(dropped); }
  if (earlierLook === undefined) looks.delete(key);
  else looks.set(key, earlierLook);
  rememberReviewers(context);
  if (!refusedHeads.has(dropped)) { refusedHeads.add(dropped); log(errorLine(`${started.refusal}${nextTryOf({ unclaimed: started.unclaimed, restarts: kind.restarts })}`, { code: "reviewer-start-failed", ticket: heldBy(context, url)?.ticket.key })); }
  return { refusal: started.refusal, tookOver: null, ...withUnclaimed(started.unclaimed) };
}

/** When a refused start is tried again, for the log (HEY-337): said of a claim that could not be made (`unclaimed`), except for a fresh reviewer for an ended one (`restarts`), whose next try has a time of its own. PURE. */
const nextTryOf = ({ unclaimed, restarts }: NextTry): string => (unclaimed === undefined || restarts === true ? "" : NEXT_TRY_WORDS);

/**
 * Counts a start that came to `refusal` for `key` (`url@head`), or clears the count when it started (`refusal` null) (A11-241). Only herdr's own refusal to start an agent counts (`herdrStartRefusalReason`): any other refusal
 * is something else in the way, and ends the run of herdr's. The same reason as last time adds one; a different reason starts again at 1. Returns whether the memory changed, for the caller to write.
 * @param context the pool
 * @param key the `url@head` the start is for
 * @param refusal what the start was refused with, or null when it started
 */
function shouldCountStartRefusal(context: PoolContext, key: string, refusal: string | null): boolean {
  const { refusals } = context.reviewerMemory;
  const reason = refusal === null ? null : herdrStartRefusalReason(refusal);
  if (reason === null) return refusals.delete(key);
  const before = refusals.get(key);
  refusals.set(key, { reason, count: before?.reason === reason ? before.count + 1 : 1 });
  return true;
}

/**
 * Says how long after its checks were first read green a head's reviewer started, and that it was late when it was past {@link REVIEW_START_LIMIT_MS}, so the idle gaps show in the log (A11-306). Forgets the head's green.
 * @param context the pool
 * @param on the pull request's address, the head the reviewer started for, and its key
 * @param on.url the pull request's address
 * @param on.head the head the reviewer started for
 * @param on.key the `url@head` of the head
 */
function sayGreenGap(context: PoolContext, { url, head, key }: GreenGapRequest): void {
  const seen = context.greenSeen.get(key);
  context.greenSeen.delete(key);
  if (seen === undefined) return;
  const gap = context.now() - seen;
  log(`${url}: the reviewer started ${Math.round(gap / 1000)} s after the checks of ${head.slice(0, 8)} were first read green${gap > REVIEW_START_LIMIT_MS ? `, later than the ${REVIEW_START_LIMIT_MS / 60_000} minutes it is to start within` : ""}`);
}
