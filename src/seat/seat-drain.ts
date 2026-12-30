/**
 * HEY-69: what was queued for a working seat is delivered when the seat is free. The drain waits for the seat (`herdr agent wait`, a child the listener does
 * not block on) and then delivers that seat's entries through `ticket-mode/seat-prompt/seat-delivery.ts`: its batching, keep-or-clear and drop.
 *
 * One call is one attempt. The listener asks again every minute (`messaging/listen/listen-program.ts`), so an order outlives a seat that is busy for longer than one wait, a
 * seat out of allowance, and a restart of the listener. A call with nothing queued ends at once.
 */
import { dirname, join } from "node:path";

import { herdrReason, herdrRunQuietlyAsync, readAgents } from "../agents/herdr-agents.ts";
import { herdrAgentName } from "../herdr-agents/agent-start.ts";
import { attemptAsync } from "../lib/attempt.ts";
import { levelLine } from "../lib/text/level-line.ts";
import { foldFyis } from "../ticket-mode/seat-prompt/handoff-batch/fyi-fold.ts";
import { readHandoffs } from "../ticket-mode/seat-prompt/handoff-queue.ts";
import { orderClockIn } from "../ticket-mode/seat-prompt/order-clock.ts";
import { accountPauseTick, allowanceRefusal, unavailableReason } from "../ticket-mode/seat-prompt/seat-allowance.ts";
import { deliverToSeat } from "../ticket-mode/seat-prompt/seat-delivery.ts";
import type { AllowanceCheck, DeliveryOptions, DrainDependencies, DrainReport, LineSink, Queued, SeatDrain, SeatWait, SessionOption } from "./seat-drain.types.ts";
import { homeSeatSession } from "./seat-session.ts";

/** How long one wait lasts. Past it the listener's next call starts another. */
const WAIT_MS = 10 * 60 * 1000;
/** herdr ends its own wait at {@link WAIT_MS}; the child is killed only if it has not by this much later. */
const WAIT_GRACE_MS = 5000;

/**
 * The drain of one process, over `dependencies`: at most one wait per seat, since the delivery that ends it carries every entry the seat has by then. The call
 * returns a promise that never rejects, so a caller may leave it. A wait ends when its `until` aborts, so it does not hold the process of a listener
 * that has stopped listening.
 */
export function createSeatDrain(dependencies: DrainDependencies = {}): SeatDrain {
  const waiting = new Set<string>();
  const say = sayingChanges(dependencies.log ?? ((line) => process.stderr.write(`${line}\n`)));
  return async (seat, queuePath, until) => {
    if (waiting.has(seat)) return;
    waiting.add(seat);
    await drainSeatOnce({ seat, queuePath, until }, dependencies, say);
    waiting.delete(seat);
  };
}

/** Says why a seat's orders still wait on `log`, once for each reason: the same reason on the next minute's attempt says nothing. A delivery forgets it. */
function sayingChanges(log: LineSink): DrainReport {
  const last = new Map<string, string>();
  return {
    delivered: (seat, lines) => { last.delete(seat); for (const line of lines) log(line); },
    held: (seat, line) => { if (last.get(seat) !== line) log(line); last.set(seat, line); },
  };
}

/** One attempt to deliver what `queuePath` holds for `seat`, over `dependencies`; the wait ends when `until` aborts. It never rejects: a host whose session cannot be told, a wait that times out and a herdr that fails are each said by `say`. */
async function drainSeatOnce({ seat, queuePath, until }: SeatWait, dependencies: DrainDependencies, say: DrainReport): Promise<void> {
  const { herdr = herdrRunQuietlyAsync } = dependencies;
  const drained = await attemptAsync(async () => {
    if (ordersFor({ seat, queuePath }).length === 0) return;
    const session = dependencies.session ?? homeSeatSession();
    await herdr(waitArguments(seat, session), WAIT_MS + WAIT_GRACE_MS, until);
    deliverQueued({ seat, queuePath }, { ...dependencies, session, say });
  });
  if (!drained.ok) say.held(seat, levelLine(`messaging: the order queued for ${seat} is not delivered yet, and is tried again every minute: ${herdrReason(drained.error)}`, "info"));
}

/** What `queuePath` holds for `seat` that may wake it: an FYI rides only with a real order. */
const ordersFor = ({ seat, queuePath }: Queued) => foldFyis(readHandoffs(queuePath).filter((entry) => entry.session === seat)).deliver;

/** The `herdr` arguments that end when `seat` is free, in herdr's `session`. */
const waitArguments = (seat: string, session: string): string[] =>
  ["--session", session, "agent", "wait", herdrAgentName(seat), "--until", "idle", "--until", "done", "--timeout", String(WAIT_MS)];

/**
 * Delivers what `queuePath` holds for `seat`, in herdr's `session`. `agents` is herdr's roster,
 * `deliver` the delivery to one seat, `run` the herdr they ask, `say` where each of its lines goes, and the other `limits` say who is out of allowance.
 */
function deliverQueued({ seat, queuePath }: Queued, { session, run, agents = () => readAgents({ run, session }), deliver = deliverToSeat, say, ...limits }: DrainDependencies & DeliveryOptions): void {
  const live = agents();
  if (live === null) throw new Error("herdr did not say which seats exist");
  const waiting = ordersFor({ seat, queuePath });
  if (waiting.length === 0) return;
  const unavailable = outOfAllowance(live.map((agent) => agent.label), { session, run, ...limits });
  const clock = orderClockIn(join(dirname(queuePath), "last-order"));
  const { sent, refused } = deliver(waiting, live, { label: seat, queuePath, unavailable, clock, session, run });
  if (sent.length > 0) say.delivered(seat, sent.map((line) => `messaging: ${line}`));
  if (refused.length > 0) say.held(seat, refused.map((line) => `messaging: ${line}`).join("\n"));
}

/**
 * The rule every delivery follows ({@link allowanceRefusal}): an account at its limit on any seat of `labels` refuses every Claude seat, so an order is not spent on a
 * limit message. `pause` reads that limit, and `unavailable` answers for one seat otherwise, both asking herdr through `run`, in `session`.
 */
function outOfAllowance(labels: string[], { session, run, pause = (seats) => accountPauseTick(seats, { session, run }), unavailable = (seat) => unavailableReason(seat, { session, run }) }: DrainDependencies & SessionOption): AllowanceCheck {
  return allowanceRefusal(pause(labels), unavailable);
}

/** The listener's drain. */
export const drainWhenFree = createSeatDrain();
