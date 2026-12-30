// @ts-check

/** The attach of a planning run's plan to its ticket, the send-back or fresh planner a refused plan gets, and the hand-back of a plan the tracker refuses. */
import { join } from "node:path";

import { closedWorkOf } from "../brief-text/closed-work-account.ts";
import { escalationReason } from "../decisions/escalation.ts";
import { addedNarrowingStop, narrowingStop } from "../narrowed-lines/narrowing-check.ts";
import { ATTACH_TRIES, ATTACH_WAITS_MS, isTransient, MS_PER_SECOND } from "../outside-calls/attach-retry.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { isSameRun, log, messageOf, runMembers, runPlace, update, updateEach } from "../pool/pool-state.ts";
import { hasAfterMergeRefusal, pastSendBacks, sendBack, toSendBack } from "../pool-ticket-text/pool-plan-send-back.ts";
import type { FormatRefusal } from "../pool-ticket-text/pool-plan-send-back.types.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import { noteWorking } from "../queue/queue-transitions/working-note.ts";
import { planReadOf } from "../queue/rounds/queue-decisions.ts";
import { ticketDirectory } from "../ticket-source/ticket-paths.ts";
import { PLAN_DIR } from "../worker-files/worker-files.ts";
import type { AttachFailure, CheckedAttach, FailedAttach, GivenUp, HandBack, HandedBackOutcome, MovedPlanAt, RecordedMovedPlan } from "./plan-attach.types.ts";
import { ATTACH_FAILED, NO_PLANS, RETRY_ATTACHES } from "./plan-attach-words.ts";
import { checksFor, planFiles, sentBackRefusal } from "./plan-file-checks.ts";
import type { Refused } from "./plan-file-checks.types.ts";
import { attachMoved, attachTaken, canTakePlans } from "./plan-writes.ts";
import type { PlanTakingContext } from "./plan-writes.types.ts";
import { didReplanOnce } from "./pool-replan-once.ts";
import { roundEndsAt } from "./round-records.ts";
import { end } from "./run-end.ts";

/**
 * The entry of the ticket `key`, as the queue has it now: the planning run's own, which holds the text it was briefed with.
 * @param context the pool
 * @param key the ticket's key
 */
export const entryOf = (context: PoolContext, key: string): Entry | undefined => context.store.get().entries.find((entry) => entry.ticket.key === key);

/**
 * Whether the plan attach of the run `name` is waiting out the backoff after a failure worth trying again (A11-216): no call to the tracker is made before the time it names.
 * @param context the pool
 * @param name the run's place name, which keys its retries
 */
export const isWaitingToRetry = (context: PoolContext, name: string): boolean => (context.attachRetries.get(name)?.nextAt ?? 0) > context.now();


/**
 * Attach a planning run's files to its ticket, close its workspace, and queue the ticket again to be worked. A plan that cannot be attached ends
 * the run for a person, with its files kept in the ticket's `plan` folder, unless the failure was the network's or the tracker's own (a 5xx): then the board tries again later ({@link attachFailed}).
 * Not through `attachFiles`, whose extra step would queue the ticket again only after this pass has filled its slots.
 * It is awaited, not returned, so the run stays in `attaching` until the send-back's herdr prompt is answered and no pass settles the same `planned` meanwhile.
 * A run stopped or started again meanwhile is left as it is, since the person's last word stands.
 * @param context the pool the run is on
 * @param entry the planning run of one ticket
 */
export async function attachPlan(context: PoolContext, entry: Entry): Promise<void> {
  const { attaching } = context;
  const { name } = runPlace(context, entry);
  if (attaching.has(name) || isWaitingToRetry(context, name)) return;
  attaching.add(name);
  await attachHeldPlan(context, entry, name);
}

async function attachHeldPlan(context: PoolContext, entry: Entry, name: string): Promise<void> {
  const planDirectory = join(ticketDirectory(context.settings, entry.ticket.key), PLAN_DIR);
  try {
    await attachFoundPlan(context, entry, planDirectory);
  } catch (error) {
    attachFailed(context, entry, { err: error, failed: ATTACH_FAILED, files: `its files are in ${planDirectory}`, giveUp: (given) => parkOrReplan(context, entry, given) });
  } finally {
    context.attaching.delete(name);
  }
}

async function attachFoundPlan(context: PoolContext, entry: Entry, planDirectory: string): Promise<void> {
  const { settings } = context;
  const closed = closedWorkOf(ticketDirectory(settings, entry.ticket.key));
  const found = planFiles(planDirectory, checksFor(runPlace(context, entry).dir, entry.ticket.key, { given: entry.findingsGiven, read: entry.briefedAgainst, ticket: entry.ticket, closed }));
  if ("refusal" in found) return await settleRefusedPlan(context, entry, found);
  if (!canTakePlans(context)) return end(context, entry, { kind: "needs-human", reason: `${NO_PLANS}: attach the files in ${planDirectory} by hand` });
  const stop = found.narrowings.length === 0 ? null : await narrowingStop(context, entry.ticket.key, found.narrowings);
  if (stop !== null) return isSameRun(context, entry) ? end(context, entry, stop) : undefined;
  await attachTaken(context, entry, { found, taking: { current: () => isSameRun(context, entry), ends: () => roundEndsAt(context, entry, { members: [entry], outcomeOf: () => "planned" }) } });
}


/**
 * A plan attach of the run `entry` is in threw `err`. A refusal (a 4xx, a validation error, anything {@link isTransient} does not call a network or server failure) gives the attach up at once, naming it.
 * A network or 5xx failure is tried again by the board, from the files still on disk and without waking the planner: the wait before the next try (A11-216) and the retry number are put on the
 * card of every ticket in the run, and the run stays running. The {@link ATTACH_TRIES}th failure gives it up. A run stopped meanwhile is left as it is. `giveUp` is told why when the attach is given up: it queues a fresh
 * planner or ends the run for a person (A11-492).
 * @param context the pool the run is on
 * @param entry the run whose attach failed
 * @param failure the failed attach: its error, how it is worded, where the files are, and what is done when it is given up
 * @param failure.err the error the tracker threw
 * @param failure.failed how the failure is worded for a person
 * @param failure.files where the run's files are
 * @param failure.giveUp what is done when the board gives the attach up
 */
export function attachFailed(context: PoolContext, entry: Entry, { err, failed, files, giveUp }: AttachFailure): void {
  if (!isSameRun(context, entry)) return;
  const { attachRetries } = context;
  const { name } = runPlace(context, entry);
  if (!isTransient(err)) return giveUp({ reason: `${failed} (${messageOf(err)}): ${files}`, why: `the tracker refused to attach the plan (${messageOf(err)})` });
  const failures = (attachRetries.get(name)?.failures ?? 0) + 1;
  if (failures >= ATTACH_TRIES) return giveUp({ reason: `${failed} after ${ATTACH_TRIES} tries (${messageOf(err)}): ${files}`, why: `the tracker failed to attach the plan ${ATTACH_TRIES} times (${messageOf(err)})` });
  retryAttachLater(context, entry, { err, name, failures });
}

function retryAttachLater(context: PoolContext, entry: Entry, { err, name, failures }: FailedAttach): void {
  const { attachRetries, now } = context;
  const wait = ATTACH_WAITS_MS[failures - 1];
  const at = now();
  attachRetries.set(name, { failures, nextAt: at + wait });
  updateEach(context, runMembers(context, entry), (queue, member) => noteWorking(queue, member, { reason: `attaching the plan (retry ${failures})`, at, now: at }));
  log(`${entry.batch ?? entry.ticket.key}'s plan could not be attached (${messageOf(err)}): trying again in ${wait / MS_PER_SECOND} seconds, retry ${failures} of ${ATTACH_TRIES - 1}`);
}


/**
 * Settle the refused plan of the single-ticket planning run `entry`: a refusal its planner can fix goes back to the planner's pane while the run is running and has send-backs left (A11-288, A11-484); any other
 * refusal, one past the cap, or one whose planner could not be prompted, gets one fresh planning run briefed with it, and the second time ends the run for a person as before, saying when the cap or the prompt was why
 * (A11-492). A plan that states a conflict with a person's decision ends naming the `contradicts` item of the escalation list: only the person can change their decision.
 * @param context the pool the run is on
 * @param entry the planning run whose plan was refused
 * @param found the refusal of the plan
 */
async function settleRefusedPlan(context: PoolContext, entry: Entry, found: Refused): Promise<void> {
  if (found.contradicts === true) return end(context, entry, contradictsOutcome(entry.talk === true ? found.refusal : `${found.refusal} ${RETRY_ATTACHES}`));
  const own = canSendBack(entry) ? sentBackRefusal(entry, found) : null;
  const back = own === null ? [] : toSendBack(context, entry, [own]);
  if (back.length === 0) return parkOrReplan(context, entry, refusedFor(own === null ? found.refusal : pastSendBacks(found.refusal)));
  const unsent = await sendBack(context, entry, back);
  if (unsent === null || !isEndingWhenUnsent(back) || !isSameRun(context, entry)) return;
  parkOrReplan(context, entry, refusedFor(`${found.refusal} (it could not be sent back to its planner: ${unsent})`));
}

/**
 * The single-ticket planning run `entry` of the pool `context`, whose plan could not be attached as `given` says, gets one fresh planning run briefed with its `why` ({@link didReplanOnce}, A11-492); once its ticket has used that,
 * or for a run the board may not replace, it ends for a person on its `reason`, as before.
 */
function parkOrReplan(context: PoolContext, entry: Entry, given: GivenUp): void {
  if (!didReplanOnce(context, entry, given.why)) end(context, entry, { kind: "needs-human", reason: given.reason });
}

/** A plan the board refused, given up on with `refusal` as both the card's words and the fresh planner's. PURE. */
const refusedFor = (refusal: string): GivenUp => ({ reason: refusal, why: refusal });

/** How a planning run ends whose plan states a conflict with a person's decision (`refusal`, A11-492): naming the `contradicts` item of the escalation list, so the card says which item it waits on. PURE. */
const contradictsOutcome = (refusal: string): HandedBackOutcome => ({ kind: "needs-human", reason: escalationReason("contradicts", refusal), escalation: "contradicts" });

/**
 * Whether a send-back herdr could not prompt ends the run: an After-merge checks refusal waits for the next pass to prompt again (A11-288); any other refusal ended the run before it went back to the planner, and
 * still does when it cannot, so a pane that is gone never leaves the run retrying for ever (A11-484). PURE.
 * @param back the send-backs made to the planner
 */
export const isEndingWhenUnsent = (back: readonly FormatRefusal[]): boolean => !hasAfterMergeRefusal(back);

/** A batch member handed back with `reason`, after one fresh planning run of its own (A11-492). PURE. */
export const replanThen = (reason: string): HandBack => ({ outcome: { kind: "needs-human", reason }, replan: true });

/**
 * Attach the plan files in `directory` to the ticket `key`. Null once they are attached, or else how the ticket is handed back. A network or server failure is thrown on, for the batch to try again as a
 * whole ({@link attachFailed}); any other failure hands this one ticket back.
 * @param context the pool the run is on
 * @param key the ticket's key
 * @param directory the plan folder of the ticket
 */
export const attachFiles = (context: PoolContext, key: string, directory: string): Promise<HandBack | null> => attachChecked(context, key, { directory, check: narrowingStop, isHeldWhenRefused: true });

/**
 * {@link attachFiles} for a plan amended after the building started, which may add no narrowing.
 * @param context the pool the run is on
 * @param key the ticket's key
 * @param directory the plan folder of the ticket
 */
export const attachAmendedPlanFiles = (context: PoolContext, key: string, directory: string): Promise<HandBack | null> => attachChecked(context, key, { directory, check: addedNarrowingStop, isHeldWhenRefused: false });

/** Attach the plan of ticket `key` in `directory` for the pool `context` once `check` lets its narrowings pass; nothing is written for a run that stopped while they were judged. `isHeldWhenRefused` says a retry can attach a plan refused here. */
async function attachChecked(context: PoolContext, key: string, { directory, check, isHeldWhenRefused }: CheckedAttach): Promise<HandBack | null> {
  const member = entryOf(context, key);
  const read = member === undefined ? undefined : planReadOf(member);
  const checks = member === undefined ? { key } : checksFor(runPlace(context, member).dir, key, { given: member.findingsGiven, read, ticket: member.ticket, closed: closedWorkOf(ticketDirectory(context.settings, key)) });
  const found = planFiles(directory, checks);

  if ("refusal" in found) return found.contradicts === true ? { outcome: contradictsOutcome(isHeldWhenRefused ? `${found.refusal} ${RETRY_ATTACHES}` : found.refusal) } : replanThen(found.refusal);
  if (!canTakePlans(context)) return { outcome: { kind: "needs-human", reason: `${NO_PLANS}: attach the files in ${directory} by hand` } };
  const stop = found.narrowings.length === 0 ? null : await check(context, key, found.narrowings);
  if (stop !== null) return { outcome: stop };
  if (member !== undefined && found.narrowings.length > 0 && !isSameRun(context, member)) return null;
  return attachMovedOrReplan(context, { key, dir: directory, found, read });
}

async function attachMovedOrReplan(context: PlanTakingContext, { key, dir: directory, found, read }: MovedPlanAt): Promise<HandBack | null> {
  try {
    return await attachMovedRecorded(context, { key, found, read });
  } catch (error) {
    if (isTransient(error)) throw error;
    return replanThen(`${ATTACH_FAILED} (${messageOf(error)}): its files are in ${directory}`);
  }
}

async function attachMovedRecorded(context: PlanTakingContext, { key, found, read }: RecordedMovedPlan): Promise<null> {

  const recorded = await attachMoved(context, found.files, { key, moves: found.moves, narrowings: found.narrowings, briefed: read });
  if (recorded !== null) update(context, recorded);
  return null;
}

/**
 * Whether a refused plan can go back to its planner: the run is still running. A finished run whose unreadable outcome was corrected to `planned` (`rereadUnreadable`) has no planner to prompt, so its refusal ends it as before.
 * @param entry the run
 */
export const canSendBack = (entry: Entry): boolean => entry.phase === "running";
