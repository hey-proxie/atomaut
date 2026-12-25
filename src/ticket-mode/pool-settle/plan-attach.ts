// @ts-check

/** The attach of a planning run's plan to its ticket, the send-back or fresh planner a refused plan gets, and the hand-back of a plan the tracker refuses. */
import { type Entry, type Outcome } from "../queue/queue-entries-and-outcomes.ts";
import { join } from "node:path";
import { log, messageOf, runMembers, runPlace, isSameRun, update, updateEach } from "../pool/pool-state.ts";
import { PLAN_DIR } from "../worker-files/worker-files.ts";
import { ATTACH_TRIES, ATTACH_WAITS_MS, isTransient, MS_PER_SECOND } from "../outside-calls/attach-retry.ts";
import { closedWorkOf } from "../brief-text/closed-work-account.ts";
import { type FormatRefusal, ofAfterMerge, pastSendBacks, sendBack, toSendBack } from "../pool-ticket-text/pool-plan-send-back.ts";
import { planReadOf } from "../queue/queue-decisions.ts";
import { noteWorking } from "../queue/queue-transitions.ts";
import { escalationReason } from "../decisions/escalation.ts";
import { ticketDir } from "../ticket-source/ticket-paths.ts";
import { replanOnce } from "./pool-replan-once.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { type Refused, sentBackRefusal, checksFor, planFiles } from "./plan-file-checks.ts";
import { type Move } from "../pool-ticket-text/after-merge-move.ts";
import { type TicketRead } from "../ticket-source/ticket-read.ts";
import { roundEndsAt } from "./round-records.ts";
import { end } from "./run-end.ts";
import { attachTaken, attachMoved } from "./plan-writes.ts";

/**
 * The entry of the ticket `key`, as the queue has it now: the planning run's own, which holds the text it was briefed with.
 * @param ctx the pool
 * @param key the ticket's key
 */
export const entryOf = (ctx: PoolContext, key: string): Entry | undefined => ctx.store.get().entries.find((e) => e.ticket.key === key);

/**
 * Whether the plan attach of the run `name` is waiting out the backoff after a failure worth trying again (A11-216): no call to the tracker is made before the time it names.
 * @param ctx the pool
 * @param name the run's place name, which keys its retries
 */
export const waitingToRetry = (ctx: PoolContext, name: string): boolean => (ctx.attachRetries.get(name)?.nextAt ?? 0) > ctx.now();

/** A plan attach that failed: the error it threw, how the failure is worded for a person, where the run's files are, and what is done when the board gives the attach up. */
type AttachFailure = Readonly<{ err: unknown; failed: string; files: string; giveUp: (given: GivenUp) => void }>;

/** Why the board gave up on a plan attach: the `reason` a parked card shows, and `why` in the tracker's words, for the brief of a fresh planner (A11-492). */
export type GivenUp = Readonly<{ reason: string; why: string }>;

/**
 * Attach a planning run's files to its ticket, close its workspace, and queue the ticket again to be worked. A plan that cannot be attached ends
 * the run for a person, with its files kept in the ticket's `plan` folder, unless the failure was the network's or the tracker's own (a 5xx): then the board tries again later ({@link attachFailed}).
 * Not through `attachFiles`, whose extra step would queue the ticket again only after this pass has filled its slots.
 * It is awaited, not returned, so the run stays in `attaching` until the send-back's herdr prompt is answered and no pass settles the same `planned` meanwhile.
 * A run stopped or started again meanwhile is left as it is, since the person's last word stands.
 * @param ctx the pool the run is on
 * @param entry the planning run of one ticket
 */
export async function attachPlan(ctx: PoolContext, entry: Entry): Promise<void> {
  const { attaching } = ctx;
  const { name } = runPlace(ctx, entry);
  if (attaching.has(name) || waitingToRetry(ctx, name)) return;
  attaching.add(name);
  await attachHeldPlan(ctx, entry, name);
}

async function attachHeldPlan(ctx: PoolContext, entry: Entry, name: string): Promise<void> {
  const planDir = join(ticketDir(ctx.settings, entry.ticket.key), PLAN_DIR);
  try {
    await attachFoundPlan(ctx, entry, planDir);
  } catch (err) {
    attachFailed(ctx, entry, { err, failed: ATTACH_FAILED, files: `its files are in ${planDir}`, giveUp: (given) => parkOrReplan(ctx, entry, given) });
  } finally {
    ctx.attaching.delete(name);
  }
}

async function attachFoundPlan(ctx: PoolContext, entry: Entry, planDir: string): Promise<void> {
  const { source, settings } = ctx;
  const found = planFiles(planDir, checksFor(runPlace(ctx, entry).dir, entry.ticket.key, { given: entry.findingsGiven, read: entry.briefedAgainst, ticket: entry.ticket, closed: closedWorkOf(ticketDir(settings, entry.ticket.key)) }));
  if ("refusal" in found) return await settleRefusedPlan(ctx, entry, found);
  if (source.attachPlan === undefined) return end(ctx, entry, { kind: "needs-human", reason: `${NO_PLANS}: attach the files in ${planDir} by hand` });
  await attachTaken(ctx, entry, { found, taking: { current: () => isSameRun(ctx, entry), ends: () => roundEndsAt(ctx, entry, { members: [entry], outcomeOf: () => "planned" }) } });
}


/**
 * A plan attach of the run `entry` is in threw `err`. A refusal (a 4xx, a validation error, anything {@link isTransient} does not call a network or server failure) gives the attach up at once, naming it.
 * A network or 5xx failure is tried again by the board, from the files still on disk and without waking the planner: the wait before the next try (A11-216) and the retry number are put on the
 * card of every ticket in the run, and the run stays running. The {@link ATTACH_TRIES}th failure gives it up. A run stopped meanwhile is left as it is. `giveUp` is told why when the attach is given up: it queues a fresh
 * planner or ends the run for a person (A11-492).
 * @param ctx the pool the run is on
 * @param entry the run whose attach failed
 * @param failure the failed attach: its error, how it is worded, where the files are, and what is done when it is given up
 * @param failure.err the error the tracker threw
 * @param failure.failed how the failure is worded for a person
 * @param failure.files where the run's files are
 * @param failure.giveUp what is done when the board gives the attach up
 */
export function attachFailed(ctx: PoolContext, entry: Entry, { err, failed, files, giveUp }: AttachFailure): void {
  if (!isSameRun(ctx, entry)) return;
  const { attachRetries } = ctx;
  const { name } = runPlace(ctx, entry);
  const failures = (attachRetries.get(name)?.failures ?? 0) + 1;
  if (!isTransient(err)) return giveUp({ reason: `${failed} (${messageOf(err)}): ${files}`, why: `the tracker refused to attach the plan (${messageOf(err)})` });
  if (failures >= ATTACH_TRIES) return giveUp({ reason: `${failed} after ${ATTACH_TRIES} tries (${messageOf(err)}): ${files}`, why: `the tracker failed to attach the plan ${ATTACH_TRIES} times (${messageOf(err)})` });
  retryAttachLater(ctx, entry, { err, name, failures });
}

function retryAttachLater(ctx: PoolContext, entry: Entry, { err, name, failures }: Readonly<{ err: unknown; name: string; failures: number }>): void {
  const { attachRetries, now } = ctx;
  const wait = ATTACH_WAITS_MS[failures - 1];
  const at = now();
  attachRetries.set(name, { failures, nextAt: at + wait });
  updateEach(ctx, runMembers(ctx, entry), (queue, member) => noteWorking(queue, member, { reason: `attaching the plan (retry ${failures})`, at, now: at }));
  log(`${entry.batch ?? entry.ticket.key}'s plan could not be attached (${messageOf(err)}): trying again in ${wait / MS_PER_SECOND} seconds, retry ${failures} of ${ATTACH_TRIES - 1}`);
}


/**
 * Settle the refused plan of the single-ticket planning run `entry`: a refusal its planner can fix goes back to the planner's pane while the run is running and has send-backs left (A11-288, A11-484); any other
 * refusal, one past the cap, or one whose planner could not be prompted, gets one fresh planning run briefed with it, and the second time ends the run for a person as before, saying when the cap or the prompt was why
 * (A11-492). A plan that states a conflict with a person's decision ends naming the `contradicts` item of the escalation list: only the person can change their decision.
 * @param ctx the pool the run is on
 * @param entry the planning run whose plan was refused
 * @param found the refusal of the plan
 */
async function settleRefusedPlan(ctx: PoolContext, entry: Entry, found: Refused): Promise<void> {
  if (found.contradicts === true) return end(ctx, entry, contradictsOutcome(found.refusal));
  const own = canSendBack(entry) ? sentBackRefusal(entry, found) : null;
  const back = own === null ? [] : toSendBack(ctx, entry, [own]);
  if (back.length === 0) return parkOrReplan(ctx, entry, refusedFor(own === null ? found.refusal : pastSendBacks(found.refusal)));
  const unsent = await sendBack(ctx, entry, back);
  if (unsent === null || !endsWhenUnsent(back) || !isSameRun(ctx, entry)) return;
  parkOrReplan(ctx, entry, refusedFor(`${found.refusal} (it could not be sent back to its planner: ${unsent})`));
}

/**
 * The single-ticket planning run `entry` of the pool `ctx`, whose plan could not be attached as `given` says, gets one fresh planning run briefed with its `why` ({@link replanOnce}, A11-492); once its ticket has used that,
 * or for a run the board may not replace, it ends for a person on its `reason`, as before.
 */
function parkOrReplan(ctx: PoolContext, entry: Entry, given: GivenUp): void {
  if (!replanOnce(ctx, entry, given.why)) end(ctx, entry, { kind: "needs-human", reason: given.reason });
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
export const endsWhenUnsent = (back: readonly FormatRefusal[]): boolean => !ofAfterMerge(back);

/** How a single-ticket planning run ends when the tracker refused or failed the attach of its plan ({@link attachFailed}). */
export const ATTACH_FAILED = "the plan could not be attached";
/** How a planning run ends on a tracker that takes no plans. */
export const NO_PLANS = "this tracker takes no plans";

/**
 * How a batch member whose plan was not attached is handed back: the `outcome` its card ends on, and `replan` when the board gives its ticket a fresh planning run of its own first, briefed with that outcome's reason (A11-492):
 * a member that wrote nothing, left a folder or file that is not plain, or whose plan the board or the tracker refused. A question, a stated conflict with a person's decision and a tracker that takes no plans are a person's.
 */
export type HandBack = Readonly<{ outcome: HandedBackOutcome; replan?: true }>;

/** The outcome a planning run's ticket is handed back to a person on. */
export type HandedBackOutcome = Extract<Outcome, { kind: "needs-human" }>;

/** A batch member handed back with `reason`, after one fresh planning run of its own (A11-492). PURE. */
export const replanThen = (reason: string): HandBack => ({ outcome: { kind: "needs-human", reason }, replan: true });

/**
 * Attach the plan files in `dir` to the ticket `key`. Null once they are attached, or else how the ticket is handed back. A network or server failure is thrown on, for the batch to try again as a
 * whole ({@link attachFailed}); any other failure hands this one ticket back.
 * @param ctx the pool the run is on
 * @param key the ticket's key
 * @param dir the plan folder of the ticket
 */
export async function attachFiles(ctx: PoolContext, key: string, dir: string): Promise<HandBack | null> {
  const member = entryOf(ctx, key);
  const read = member === undefined ? undefined : planReadOf(member);
  const found = planFiles(dir, member === undefined ? { key } : checksFor(runPlace(ctx, member).dir, key, { given: member.findingsGiven, read, ticket: member.ticket, closed: closedWorkOf(ticketDir(ctx.settings, key)) }));
  if ("refusal" in found) return found.contradicts === true ? { outcome: contradictsOutcome(found.refusal) } : replanThen(found.refusal);
  if (ctx.source.attachPlan === undefined) return { outcome: { kind: "needs-human", reason: `${NO_PLANS}: attach the files in ${dir} by hand` } };
  return attachMovedOrReplan(ctx, { key, dir, found, read });
}

async function attachMovedOrReplan(ctx: PoolContext, { key, dir, found, read }: Readonly<{ key: string; dir: string; found: Readonly<{ files: string[]; moves: Move[] }>; read: TicketRead | undefined }>): Promise<HandBack | null> {
  try {
    return await attachMovedRecorded(ctx, { key, found, read });
  } catch (err) {
    if (isTransient(err)) throw err;
    return replanThen(`${ATTACH_FAILED} (${messageOf(err)}): its files are in ${dir}`);
  }
}

async function attachMovedRecorded(ctx: PoolContext, { key, found, read }: Readonly<{ key: string; found: Readonly<{ files: string[]; moves: Move[] }>; read: TicketRead | undefined }>): Promise<null> {
  const recorded = await attachMoved(ctx, found.files, { key, moves: found.moves, briefed: read });
  if (recorded !== null) update(ctx, recorded);
  return null;
}

/**
 * Whether a refused plan can go back to its planner: the run is still running. A finished run whose unreadable outcome was corrected to `planned` (`rereadUnreadable`) has no planner to prompt, so its refusal ends it as before.
 * @param entry the run
 */
export const canSendBack = (entry: Entry): boolean => entry.phase === "running";
