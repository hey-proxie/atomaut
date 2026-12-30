// @ts-check

import { existsSync, readFileSync, statSync } from "node:fs";
import { basename, join } from "node:path";

import { reviewVerdict as readVerdict } from "../../../review/review-verdict.ts";
import type { Entry, Queue } from "../../queue/queue-entries-and-outcomes.ts";
import { decisionUnrecorded, plannerDecided, workerRoundEnded } from "../../queue/review/queue-standoff.ts";
import type { Decided, PlannerDecision } from "../../queue/review/queue-standoff.types.ts";
import type { ReviewerPort } from "../../reviewer-port/reviewer-port.ts";
import { parseStandoffDecision } from "../../round-limits/standoff-decision.ts";
import { STANDOFF_DECISION_FILE } from "../../round-limits/standoff-files.ts";
import type { PoolContext } from "../pool-context.types.ts";
import { messageOf, runPlace, update } from "../pool-state.ts";
import type { VerdictRef } from "./index.types.ts";
import { settleDecision } from "./pool-deciding.ts";
import type { AttachAmended, Pending, RefusalGiven, RefusedVerdict, StandoffSettled } from "./pool-standoff.types.ts";
import { isRecordedNow, refusedBlockOf } from "./pool-standoff/refused-block.ts";
import { heldBy, markBlockOver, recordAnswered, wasRecorded } from "./pool-standoff/rereview-record.ts";

/** How the verdict door names the copy it keeps of a verdict it refuses (`keep_refused_verdict` in `pr-review-verdict.sh`): a verdict file with this name was refused by the door, and the reviewer's own was not. */
const REFUSED_PREFIX = "refused-";

/**
 * A RE-REVIEW THE VERDICT DOOR REFUSED IS RECORDED (A11-290): the `reviewer` of the head of `state`, the pull request at `url`, with a standing block has ended or is gone ({@link refusedBlockOf}), no second review was posted, and it left a verdict file written
 * since its look began. Its verdict and reasons are logged on the run that holds the pull request, as a `rereview` event ("rereview: still not convinced"), the stand-off is opened for a `not convinced` one (a `needs a decision` one opens none, and is put before a person by {@link decisionAskedOf}), and the result is commented on
 * the pull request. Once for each re-review: the log is what says it was done, or, for a pull request no run holds, the pool `context`'s memory of the sweep. `repliesSince` reads the worker's replies after the block, `keepAsk` is handed the refused verdict's text before the record is written,
 * since no later sweep reads the file again (HEY-82), and `markRefusedOver` marks the head's look once a refusal over an earlier commit's block is recorded (HEY-250).
 * A re-review that stays not convinced at an unchanged head is never lost: the verdict door keeps a copy of the verdict it refused, and this reads it once the reviewer has ended.
 * Replies that could not be read are not "no reply": whether the worker disputed a decision is unknown, so nothing is recorded on this sweep, and the next sweep asks again.
 * A comment already on the pull request says the re-review was recorded, after a restart or for a pull request no run holds, so it is not posted again.
 * @param context the pool
 * @param reviewer the reviewer of the head
 * @param given the pull request's address, the review state of the head, and the seams
 * @param given.url the pull request's address
 * @param given.state the review state of the head
 * @param given.seams the worker's replies (`repliesSince` reads them since a time, or null when they cannot be read), the refused ask's keeper (`keepAsk` keeps the refused verdict's text) and the refusal's mark (`markRefusedOver` marks a refusal over a block at an earlier commit)
 */
export async function recordRefusedRereview(context: PoolContext, reviewer: ReviewerPort, given: RefusalGiven): Promise<void> {
  const { url, state, seams } = given;
  const { head } = state;
  const block = await refusedBlockOf({ context, reviewer }, url, state);
  const look = context.reviewerMemory.looks.get(`${url}@${head}`);
  if (block === null || look === undefined) return;
  await recordRefusal({ context, reviewer, url, state, block, look, seams });
}

/**
 * Record the refused re-review of `rereview` once, when the door refused its verdict and the worker's replies can be read. The run is read again for the record, after the checkout and the replies were.
 * @param rereview what the sweep knows of the re-review
 */
async function recordRefusal(rereview: Pending): Promise<void> {
  const held = heldBy(rereview.context, rereview.url);
  const began = { url: rereview.url, head: rereview.state.head, since: rereview.look.at };
  if (wasRecorded(rereview.context, held, began)) return markIfNotConvinced(rereview);
  const refused = await refusedVerdictOf(rereview.reviewer, { pr: rereview.url, head: rereview.state.head }, rereview.look.at);
  if (refused === null || !isRecordedNow(rereview.block, refused.verdict, held)) return;
  const said = await rereview.seams.repliesSince(rereview.block.at);
  if (said === null) return;
  await recordAnswered(rereview, { refused, held: heldBy(rereview.context, rereview.url), began, said });
}

/**
 * Mark the head's look over an earlier block, when the door's refusal over it is a not-convinced one.
 * @param rereview what the sweep knows of the re-review
 */
async function markIfNotConvinced(rereview: Pending): Promise<void> {
  if (rereview.block.over !== undefined && await wasRefusedNotConvincedSince(rereview.reviewer, { pr: rereview.url, head: rereview.state.head }, rereview.look.at)) markBlockOver(rereview);
}

/** Whether the door refused a verdict of the `reviewer` for `ref` that was written since `since`: the head is then the stand-off's, and no unposted verdict of it (HEY-145). */
export const wasRefusedSince = async (reviewer: ReviewerPort, ref: VerdictRef, since: number): Promise<boolean> => await refusedVerdictOf(reviewer, ref, since) !== null;

/** Whether the door refused a `not convinced` of the `reviewer` for `ref` that was written since `since`: the only refusal the board records over a block at an earlier commit (HEY-250). */
export async function wasRefusedNotConvincedSince(reviewer: ReviewerPort, ref: VerdictRef, since: number): Promise<boolean> {
  const refused = await refusedVerdictOf(reviewer, ref, since);
  return refused?.verdict === "not-convinced";
}

/**
 * The verdict file the door refused, when it was written since the re-review began (`since`) and carries a verdict: its text and its word. Null otherwise. A reviewer's own file that the door never saw (it ended without calling it) is no refusal,
 * so only the door's copy is read.
 * @param reviewer the reviewer whose verdict file is read
 * @param ref the pull request and the head
 * @param ref.pr the pull request's address
 * @param ref.head the commit the re-review looked at
 * @param since when the re-review began
 */
async function refusedVerdictOf(reviewer: ReviewerPort, ref: VerdictRef, since: number): Promise<RefusedVerdict | null> {
  const file = await reviewer.verdictFileOf(ref);
  return file === null || !basename(file).startsWith(REFUSED_PREFIX) ? null : readRefusedVerdict(file, since);
}

/**
 * The verdict in a refused verdict file written since `since`, or null when it is unreadable, too old, or carries none.
 * @param file the refused verdict file
 * @param since when the re-review began
 */
function readRefusedVerdict(file: string, since: number): RefusedVerdict | null {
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
function verdictWrittenSince(file: string, since: number): RefusedVerdict | null {
  if (statSync(file).mtimeMs < since) return null;
  const text = readFileSync(file, "utf8");
  const { verdict } = readVerdict(text);
  return verdict === "unrecognised" || verdict === "none" ? null : { text, verdict };
}

/**
 * The deciding agent's round ended `reviewed`: its decision is read from the run's folder. An `amended` one first attaches the amended plan (`attachAmended`, which answers null once it is attached, else the words that refuse it); an `overridden` one passes the
 * board's two guards first and is taken as `upheld`, with the guard's words, when either trips (A11-553). The decision is then written into the ticket's Decisions, whichever it is, and the round ends. Answers the decision for the caller to end the run with and record,
 * and whether the ticket holds it, or the refusal.
 * The re-review is left to the sweep: the plan's decisions are in the re-review's brief and its look, so an amended decision is a new answer and the reviewer re-reviews bound by it.
 * @param context the pool
 * @param entry the run whose planner round ended
 * @param attachAmended attaches the amended plan, answering null once it is attached or the words that refuse it
 */
export async function settlePlannerRound(context: PoolContext, entry: Entry, attachAmended: AttachAmended): Promise<StandoffSettled> {
  const read = decisionOf(runPlace(context, entry).dir);
  if (typeof read === "string") return { refused: read };
  if (read.decision === "amended") {
    const refused = await attachAmended();
    if (refused !== null) return { refused };
  }
  return { decided: await settleDecision(context, entry, read) };
}

/**
 * What the deciding agent's round wrote in {@link STANDOFF_DECISION_FILE}, or why it is no decision. An amended one is judged on its plan folder later, when the plan is attached.
 * @param directory the run's folder
 */
function decisionOf(directory: string): PlannerDecision | string {
  const path = join(directory, STANDOFF_DECISION_FILE);
  return existsSync(path) ? parsedDecision(path) : `the planner's round wrote no ${STANDOFF_DECISION_FILE}`;
}

/**
 * The decision the file holds, or why it cannot be read.
 * @param path the decision file
 */
function parsedDecision(path: string): PlannerDecision | string {
  try {
    return parseStandoffDecision(readFileSync(path, "utf8"), path);
  } catch (error) {
    return `${path} cannot be read (${messageOf(error).split("\n", 1)[0]})`;
  }
}

/** The deciding agent's round ended with `decided`: record it on the run, which has finished by now, with whether the ticket's Decisions hold it. `context` is the pool and `key` the run's ticket. */
export function recordPlannerDecision(context: PoolContext, key: string, decided: Decided): void {
  const planned = (queue: Queue): Queue => plannerDecided(queue, key, { decision: decided.decision, now: context.now() });
  update(context, (queue) => (decided.recorded ? planned(queue) : decisionUnrecorded(planned(queue), key)));
}

/**
 * The worker's round for the stand-off ended: both routes that apply have ended.
 * @param context the pool
 * @param key the run's ticket
 */
export const recordWorkerRoundEnded = (context: PoolContext, key: string): void => update(context, (queue) => workerRoundEnded(queue, key));
