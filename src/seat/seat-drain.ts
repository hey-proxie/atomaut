/**
 * HEY-69: what was queued for a working seat is delivered when the seat is free, not at the next `work:tick`. A tick is every 2 minutes and has taken
 * 6 min 44 s; a chat message that could not be typed into the live turn should not wait for one. The drain waits for the seat (`herdr agent wait`, a child
 * the listener does not block on) and then delivers that seat's entries by the tick's rules, through `ticket-mode/seat-prompt/seat-delivery.ts`: the same
 * batching, keep-or-clear and drop. The tick stays behind it.
 *
 * A tick that delivers the same entry at the same moment can make the seat read it twice. That is accepted (docs/messaging.md): once the first has
 * landed, the order clock keeps the second from clearing.
 */
import { dirname, join } from "node:path";

import { firstLine, herdrAgentName, herdrRunAsync, readAgents } from "../agents/herdr-agents.ts";
import { attemptAsync } from "../lib/attempt.ts";
import { homeSeatSession } from "./seat-session.ts";
import { foldFyis } from "../ticket-mode/seat-prompt/handoff-batch.ts";
import { readHandoffs } from "../ticket-mode/seat-prompt/handoff-queue.ts";
import { orderClockIn } from "../ticket-mode/seat-prompt/order-clock.ts";
import { accountPauseTick, allowanceRefusal, unavailableReason } from "../ticket-mode/seat-prompt/seat-allowance.ts";
import { deliverToSeat } from "../ticket-mode/seat-prompt/seat-delivery.ts";
import type { AllowanceCheck, DeliveryOptions, DrainDependencies, Queued, SeatDrain, SeatWait, SessionOption, SessionWait } from "./seat-drain.types.ts";

/** How long one wait lasts. Past it the tick, which runs anyway, is the delivery. */
const WAIT_MS = 10 * 60 * 1000;
/** herdr ends its own wait at {@link WAIT_MS}; the child is killed only if it has not by this much later. */
const WAIT_GRACE_MS = 5_000;

/**
 * The drain of one process, over `dependencies`: at most one wait per seat, since the delivery that ends it carries every entry the seat has by then. The call
 * returns a promise that never rejects, so a caller may leave it. A wait ends when its `until` aborts, so it does not hold the process of a listener
 * that has stopped listening.
 */
export function createSeatDrain(dependencies: DrainDependencies = {}): SeatDrain {
  const waiting = new Set<string>();
  return async (seat, queuePath, until) => {
    if (waiting.has(seat)) return;
    waiting.add(seat);
    await drainSeatOnce({ seat, queuePath, until }, dependencies, waiting);
  };
}

async function drainSeatOnce({ seat, queuePath, until }: SeatWait, dependencies: DrainDependencies, waiting: Set<string>): Promise<void> {
  const { herdr = herdrRunAsync } = dependencies;
  try {
    await drainAfter((session) => herdr(waitArguments(seat, session), WAIT_MS + WAIT_GRACE_MS, until), { seat, queuePath }, dependencies);
  } finally {
    waiting.delete(seat);
  }
}

/** The `herdr` arguments that end when `seat` is free, in herdr's `session`. */
const waitArguments = (seat: string, session: string): string[] =>
  ["--session", session, "agent", "wait", herdrAgentName(seat), "--until", "idle", "--until", "done", "--timeout", String(WAIT_MS)];

/**
 * Delivers what is `queued` once `freed` settles, in the herdr session of this host's seats (`freed` is told it). A host whose session cannot be told, a wait that times out
 * and a herdr that fails are each one line on the log of `dependencies`.
 */
async function drainAfter(freed: SessionWait, queued: Queued, dependencies: DrainDependencies): Promise<void> {
  const { log = (line: string) => process.stderr.write(`${line}\n`) } = dependencies;
  const drained = await attemptAsync(async () => {
    const session = dependencies.session ?? homeSeatSession();
    await freed(session);
    deliverQueued(queued, { ...dependencies, session, log });
  });
  if (!drained.ok) log(`messaging: the order queued for ${queued.seat} was not delivered early, so the next work:tick delivers it: ${firstLine(drained.error)}`);
}

/**
 * Delivers what `queuePath` holds for `seat`, in herdr's `session`. An FYI rides only with a real order, as on a tick. `agents` is herdr's roster,
 * `deliver` the delivery to one seat, `run` the herdr they ask, `log` where each of its lines goes, and the other `limits` say who is out of allowance.
 */
function deliverQueued({ seat, queuePath }: Queued, { session, run, agents = () => readAgents(run, { session }), deliver = deliverToSeat, log, ...limits }: DrainDependencies & DeliveryOptions): void {
  const live = agents();
  if (live === null) throw new Error("herdr did not say which seats exist");
  const waiting = foldFyis(readHandoffs(queuePath).filter((entry) => entry.session === seat)).deliver;
  if (waiting.length === 0) return;
  const unavailable = outOfAllowance(live.map((agent) => agent.label), { session, run, ...limits });
  const clock = orderClockIn(join(dirname(queuePath), "last-order"));
  const { sent, refused } = deliver(waiting, live, { label: seat, queuePath, unavailable, clock, session, run });
  for (const line of [...sent, ...refused]) log(`messaging: ${line}`);
}

/**
 * The tick's own rule ({@link allowanceRefusal}): an account at its limit on any seat of `labels` refuses every Claude seat, so an order is not spent on a
 * limit message. `pause` reads that limit, and `unavailable` answers for one seat otherwise, both asking herdr through `run`, in `session`.
 */
function outOfAllowance(labels: string[], { session, run, pause = (seats) => accountPauseTick(seats, { session, run }), unavailable = (seat) => unavailableReason(seat, { session, run }) }: DrainDependencies & SessionOption): AllowanceCheck {
  return allowanceRefusal(pause(labels), unavailable);
}

/** The listener's drain. */
export const drainWhenFree = createSeatDrain();
