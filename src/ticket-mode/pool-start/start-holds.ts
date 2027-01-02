/**
 * Why a pass starts nothing, as the board says it: the drain and the stop, the host's preflight, a run the host cannot take now, the holds the board keeps on purpose, and each queued run's own hold.
 */
import { withinTime } from "../../install/time-limit.ts";
import { levelLine } from "../../lib/text/level-line.ts";
import { waitNote } from "../board-view/pull-status-and-notes/waits-text.ts";
import { stepPausedLine } from "../board-view/steps/step-stack.ts";
import { loginSentence } from "../claude-account/claude-login.ts";
import type { Wait } from "../host-pressure/pool-fit.types.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log, messageOf } from "../pool/pool-state.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import { slotsHeld } from "../queue/queue-transitions.ts";
import { SAID_ONCE, startReadHold } from "../queue/waits/start-reads.ts";
import { isAllowanceHolding } from "../queue-store/queue/allowance-hold.ts";
import { keptSlots } from "../queue-store/queue/held-back.ts";
import { repositoryHoldReason } from "../repo-holds/holds.ts";
import type { AwaitedWork } from "./index.types.ts";
import { isRebootHeld } from "./pool-drain.ts";
import { noteFillCompleted, noteFillEarly, noteFillHolding } from "./pool-figures.ts";
import type { HostLoadAt } from "./start-holds.types.ts";

/** Why a pass starts nothing on purpose (`holding` in the health figures): a restart does not mend either. */
export const DRAINING = "an update is draining, so no run starts until it has applied";
export const REBOOTING = "the host is draining for a kernel reboot, so no run starts";
const STOPPING = "the instance is stopping, so no run starts";
export const PREFLIGHT_FAILING = "a command of tickets.preflight fails, so no run starts";

/** Whether the pool `context` starts nothing more, asked after a wait: the instance is stopping, or the host is draining for a reboot. */
export const isShutToStarts = (context: PoolContext): boolean => context.fillState.isStopping() || isRebootHeld(context);

/** Runs `start`, unless a reboot holds the starts of the pool `context`: the run then stays queued. Asked at the start itself, since a wait came before it. */
export const unlessRebootHeld = (context: PoolContext, start: AwaitedWork): Promise<void> => (isRebootHeld(context) ? Promise.resolve() : start());

/** The most queued runs a line says the reason of. */
const WHY_LISTED = 8;

/** Why a pass starts no run when each one it would have started is `unfit` for the host (HEY-143), or null when none is. The figures are left out, so a wait that lasts is said once. PURE. */
export function fitHold(unfit: ReadonlyMap<string, Wait>): string | null {
  const refused = [...unfit].filter(([, { givesWay }]) => givesWay !== true);
  if (refused.length === 0) return null;
  const named = refused.slice(0, WHY_LISTED).map(([key, { brief }]) => `${key} (${brief})`);
  return `${refused.length} queued that the host cannot take now: ${named.join("; ")}${refused.length > WHY_LISTED ? `; and ${refused.length - WHY_LISTED} more` : ""}`;
}

/**
 * Why no queued run starts now, or null when there is nothing the pass can explain: no run is queued, or every slot is held (a full board starts nothing and says nothing). The queue is paused, the host is loaded past its
 * cores, the Claude allowance is spent until its reset (A11-434), or each queued run is held, with the reason the board shows on its card (`now` is the pool's clock, which the age of what was read is judged by, A11-364). The reasons leave out the time a retry is at, so a read that
 * keeps failing is said once. PURE.
 * @param queue the queue whose runs are read
 * @param options the host's load and cores, and the pool's clock
 * @param options.load the host's load average
 * @param options.cores the cores of the host
 * @param options.now the pool's clock, in ms
 */
export function whyNothingStarts(queue: Queue, options: HostLoadAt): string | null {
  const { load, cores, now } = options;
  const queued = queuedWithFreeSlots(queue);
  if (queued.length === 0) return null;
  const deliberate = deliberateHold(queue, { load, cores, now });
  if (deliberate !== null) return deliberate;
  const held = queued.map((entry) => `${entry.ticket.key} (${heldNote(entry, queue, now)})`);
  return `${queued.length} queued with free slots, and none starts: ${held.slice(0, WHY_LISTED).join("; ")}${held.length > WHY_LISTED ? `; and ${held.length - WHY_LISTED} more` : ""}`;
}

/**
 * Why the board holds every queued run on purpose, or null: the queue is paused, the host is loaded past its cores, the Claude allowance is spent until its reset (A11-434), or the host's Claude login is expired (HEY-120). A restart mends none of these, so `fill()`
 * records it in `holding` and the watchdog does not restart for `no-start` while it stands (A11-472). Null, like {@link whyNothingStarts}, when no run is queued or every slot is held. The load is left out of the text,
 * so a hold that lasts reads the same on every pass. PURE.
 * @param queue the queue whose hold is read
 * @param options the host's load and cores, and the pool's clock
 * @param options.load the host's load average
 * @param options.cores the cores of the host
 * @param options.now the pool's clock, in ms
 */
export function deliberateHold(queue: Queue, options: HostLoadAt): string | null {
  const { load, cores, now } = options;
  const queued = queuedWithFreeSlots(queue);
  if (queued.length === 0) return null;
  if (queue.paused) return `${queued.length} queued, and the queue is paused`;
  if (load > cores) return `${queued.length} queued, and the host's load is past its ${cores} cores`;
  if (isAllowanceHolding(queue, now)) return `${queued.length} queued, and the Claude allowance is spent until ${new Date(queue.allowance?.until ?? now).toISOString()}`;
  if (queue.claudeLogin !== undefined) return `${queued.length} queued, and ${loginSentence(queue.claudeLogin.host)}`;
  return null;
}

/**
 * The queued runs, or none when every slot is held: a full board starts nothing and says nothing. PURE.
 * @param queue the queue whose free slots are counted
 */
function queuedWithFreeSlots(queue: Queue): Entry[] {
  return queue.max <= slotsHeld(queue) ? [] : queue.entries.filter((entry) => entry.phase === "queued");
}

/**
 * What holds a queued run now, as the board says it: its blockers or plan not read (or read too long ago), its repository held (HEY-109), the wait its card shows, or a slot kept for an urgent run (HEY-276). PURE.
 * @param entry the queued run
 * @param queue the queue the run is in
 * @param now the pool's clock, in ms
 */
function heldNote(entry: Entry, queue: Queue, now: number): string {
  if (entry.competing !== undefined) return `two builds compete: ${entry.competing.doing}`;
  return startReadHold(entry, { now, wording: SAID_ONCE }) ?? repositoryHoldReason(entry, queue) ?? waitNote(entry, queue.entries) ?? (entry.talk === true ? null : stepPausedLine(entry)) ?? (keptSlots(queue, now) > 0 ? "a slot is kept for an urgent run that was just planned" : "nothing holds it");
}

/**
 * A pass of a draining host: it starts nothing, and is a completed pass that ended early on purpose, with `holding` in the health figures and `said` in the log.
 * @param context the pool being filled
 * @param holding why it holds, as the health figures say it
 * @param said why it holds, as the log says it
 */
export function holdForDrain(context: PoolContext, holding: string, said: string): void {
  noteFillHolding(context, holding);
  noteFillCompleted(context);
  noteFillEarly(context, holding);
  saidWhyIdle(context, said);
}

/** How {@link preflightHold} starts each reason: a fault of the host, so it states no level and is judged by its words. */
const PREFLIGHT_SAYS = "the host's preflight ";

/**
 * Say why `fill` starts nothing, when it is not what it said last (`context.idleSaid`). `null` is a pass that has no reason to give, and makes the next reason new.
 * @param context the pool being filled
 * @param reason why nothing starts, or null when there is no reason to give
 */
export function saidWhyIdle(context: PoolContext, reason: string | null): void {
  if (context.idleSaid.isRepeat(reason)) return;
  context.idleSaid.keep(reason);
  if (reason !== null) log(reason.startsWith(PREFLIGHT_SAYS) ? `fill: ${reason}` : levelLine(`fill: ${reason}`, "info"));
}

/**
 * Why the host's preflight holds the starts, or null when it passes. It is asked within `context.readMs`: a check that throws or does not answer holds the starts as a failed one does (A11-359). The reason is `fill`'s to say, once
 * (`saidWhyIdle`), so a gate that keeps failing is not logged on every pass.
 * @param context the pool, with its gate and its read limit
 */
export async function preflightHold(context: PoolContext): Promise<string | null> {
  try {
    const result = await withinTime(context.readMs, "the host's preflight", context.gate.check());
    return result.ok ? null : `${PREFLIGHT_SAYS}${result.name} does not pass (${result.reason})`;
  } catch (error) {
    return `${PREFLIGHT_SAYS}could not be asked (${messageOf(error)})`;
  }
}

/**
 * A pass of a stopping instance: it starts nothing, and is a completed pass that ended early on purpose, saying why. A stopping instance is waiting for the runs that are starting to finish.
 * @param context the pool being filled
 */
export function holdForStop(context: PoolContext): void {
  noteFillHolding(context, STOPPING);
  noteFillCompleted(context);
  noteFillEarly(context, STOPPING);
}
