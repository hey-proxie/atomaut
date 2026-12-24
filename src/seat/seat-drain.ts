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

/** How long one wait lasts. Past it the tick, which runs anyway, is the delivery. */
const WAIT_MS = 10 * 60 * 1000;
/** herdr ends its own wait at {@link WAIT_MS}; the child is killed only if it has not by this much later. */
const WAIT_GRACE_MS = 5_000;

export type DrainDeps = {
  herdr?: (args: string[], timeoutMs: number, until?: AbortSignal) => Promise<unknown>;
  agents?: () => { label: string; status: string; }[] | null;
  deliver?: typeof deliverToSeat;
  /** The account's limit in force now, asked of every seat in `labels`, or `null`. */
  pause?: (labels: string[]) => ReturnType<typeof accountPauseTick>;
  /** Why one seat is out of allowance, or `null`. */
  unavailable?: (label: string) => string | null;
  log?: (line: string) => void;
  /** The herdr session the seat lives in: this host's ({@link homeSeatSession}) by default. Resolved when a seat is queued for, not when the drain is made. */
  session?: string;
  /** The synchronous herdr the roster, the allowance reads and the delivery ask; real by default. */
  run?: (args: string[]) => string;
};

type Queued = { seat: string; queuePath: string; };

/**
 * The drain of one process, over `deps`: at most one wait per seat, since the delivery that ends it carries every entry the seat has by then. The call
 * returns a promise that never rejects, so a caller may leave it. A wait ends when its `until` aborts, so it does not hold the process of a listener
 * that has stopped listening.
 */
export function createSeatDrain(deps: DrainDeps = {}): (seat: string, queuePath: string, until?: AbortSignal) => Promise<void> {
  const { herdr = herdrRunAsync } = deps;
  const waiting = new Set<string>();
  return async (seat, queuePath, until) => {
    if (waiting.has(seat)) return;
    waiting.add(seat);
    await drainAfter((session) => herdr(waitArgs(seat, session), WAIT_MS + WAIT_GRACE_MS, until), { seat, queuePath }, deps).finally(() => waiting.delete(seat));
  };
}

/** The `herdr` arguments that end when `seat` is free, in herdr's `session`. */
const waitArgs = (seat: string, session: string): string[] =>
  ["--session", session, "agent", "wait", herdrAgentName(seat), "--until", "idle", "--until", "done", "--timeout", String(WAIT_MS)];

/**
 * Delivers what is `queued` once `freed` settles, in the herdr session of this host's seats (`freed` is told it). A host whose session cannot be told, a wait that times out
 * and a herdr that fails are each one line on the log of `deps`.
 */
async function drainAfter(freed: (session: string) => Promise<unknown>, queued: Queued, deps: DrainDeps): Promise<void> {
  const { log = (line: string) => process.stderr.write(`${line}\n`) } = deps;
  const drained = await attemptAsync(async () => {
    const session = deps.session ?? homeSeatSession();
    await freed(session);
    deliverQueued(queued, { ...deps, session, log });
  });
  if (!drained.ok) log(`messaging: the order queued for ${queued.seat} was not delivered early, so the next work:tick delivers it: ${firstLine(drained.error)}`);
}

/**
 * Delivers what `queuePath` holds for `seat`, in herdr's `session`. An FYI rides only with a real order, as on a tick. `agents` is herdr's roster,
 * `deliver` the delivery to one seat, `run` the herdr they ask, `log` where each of its lines goes, and the other `limits` say who is out of allowance.
 */
function deliverQueued({ seat, queuePath }: Queued, { session, run, agents = () => readAgents(run, { session }), deliver = deliverToSeat, log, ...limits }: DrainDeps & { session: string; log: (line: string) => void; }): void {
  const live = agents();
  if (live === null) throw new Error("herdr did not say which seats exist");
  const waiting = foldFyis(readHandoffs(queuePath).filter((entry) => entry.session === seat)).deliver;
  if (waiting.length === 0) return;
  const unavailable = outOfAllowance(live.map((agent) => agent.label), { session, run, ...limits });
  const { sent, refused } = deliver(waiting, live, { label: seat, queuePath, unavailable, clock: orderClockIn(join(dirname(queuePath), "last-order")), session, run });
  for (const line of [...sent, ...refused]) log(`messaging: ${line}`);
}

/**
 * The tick's own rule ({@link allowanceRefusal}): an account at its limit on any seat of `labels` refuses every Claude seat, so an order is not spent on a
 * limit message. `pause` reads that limit, and `unavailable` answers for one seat otherwise, both asking herdr through `run`, in `session`.
 */
function outOfAllowance(labels: string[], { session, run, pause = (seats) => accountPauseTick(seats, { session, run }), unavailable = (seat) => unavailableReason(seat, { session, run }) }: DrainDeps & { session: string; }): (label: string) => string | null {
  return allowanceRefusal(pause(labels), unavailable);
}

/** The listener's drain. */
export const drainWhenFree = createSeatDrain();
