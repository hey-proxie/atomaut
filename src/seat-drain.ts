/**
 * HEY-69: what was queued for a working seat is delivered when the seat is free, not at the next `work:tick`. A tick is every 2 minutes and has taken
 * 6 min 44 s; a chat message that could not be typed into the live turn should not wait for one. The drain waits for the seat (`herdr agent wait`, a child
 * the listener does not block on) and then runs the tick's own delivery over that seat's entries: the same batching, keep-or-clear and drop. Nothing new
 * delivers, and the tick stays behind it.
 *
 * A tick that delivers the same entry at the same moment can make the seat read it twice. That is accepted (docs/messaging.md): once the first has
 * landed, the order clock keeps the second from clearing.
 */
import { dirname, join } from "node:path";

import { pauseRefusal } from "./account-limit.ts";
import { firstLine, herdrAgentName, herdrRunAsync, readAgents } from "./herdr-agents.ts";
import { attemptAsync } from "./lib/attempt.ts";
import { accountPauseTick, unavailableReason } from "./wake/exit-and-limits.ts";
import { foldFyis } from "./wake/fyi-queue.ts";
import { orderClockIn } from "./wake/merge-queue-wait.ts";
import { rosterFrom } from "./wake/pull-request-spawn-orders.ts";
import { readHandoffs } from "./wake/seat-reset.ts";
import { deliverHandoffs } from "./wake/session-endings.ts";

/** How long one wait lasts. Past it the tick, which runs anyway, is the delivery. */
const WAIT_MS = 10 * 60 * 1000;
/** herdr ends its own wait at {@link WAIT_MS}; the child is killed only if it has not by this much later. */
const WAIT_GRACE_MS = 5_000;

export type DrainDeps = {
  herdr?: (args: string[], timeoutMs: number, until?: AbortSignal) => Promise<unknown>;
  agents?: () => { label: string; status: string; }[] | null;
  deliver?: typeof deliverHandoffs;
  /** The account's limit in force now, asked of every seat in `labels`, or `null`. */
  pause?: (labels: string[]) => ReturnType<typeof accountPauseTick>;
  /** Why one seat is out of allowance, or `null`. */
  unavailable?: (label: string) => string | null;
  log?: (line: string) => void;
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
    await drainAfter(() => herdr(waitArgs(seat), WAIT_MS + WAIT_GRACE_MS, until).finally(() => waiting.delete(seat)), { seat, queuePath }, deps);
  };
}

/** The `herdr` arguments that end when `seat` is free. */
const waitArgs = (seat: string): string[] =>
  ["--session", "org", "agent", "wait", herdrAgentName(seat), "--until", "idle", "--until", "done", "--timeout", String(WAIT_MS)];

/** Delivers what is `queued` once `freed` settles. A wait that times out or a herdr that fails is one line on the log of `deps`. */
async function drainAfter(freed: () => Promise<unknown>, queued: Queued, deps: DrainDeps): Promise<void> {
  const { log = (line: string) => process.stderr.write(`${line}\n`) } = deps;
  const drained = await attemptAsync(async () => {
    await freed();
    deliverQueued(queued, { ...deps, log });
  });
  if (!drained.ok) log(`messaging: the order queued for ${queued.seat} was not delivered early, so the next work:tick delivers it: ${firstLine(drained.error)}`);
}

/**
 * Runs the tick's delivery over what `queuePath` holds for `seat`. An FYI rides only with a real order, as on a tick. `agents` is herdr's roster,
 * `deliver` the tick's delivery, `log` where each of its lines goes, and the other `limits` say who is out of allowance.
 */
function deliverQueued({ seat, queuePath }: Queued, { agents = () => readAgents(), deliver = deliverHandoffs, log, ...limits }: DrainDeps & { log: (line: string) => void; }): void {
  const live = agents();
  if (live === null) throw new Error("herdr did not say which seats exist");
  const waiting = foldFyis(readHandoffs(queuePath).filter((entry) => entry.session === seat)).deliver;
  if (waiting.length === 0) return;
  const unavailable = outOfAllowance(live.map((agent) => agent.label), limits);
  const { sent, refused } = deliver(waiting, live, rosterFrom([]), { queuePath, unavailable, clock: orderClockIn(join(dirname(queuePath), "last-order")) });
  for (const line of [...sent, ...refused]) log(`messaging: ${line}`);
}

/**
 * The tick's own rule (`wake.ts`): an account at its limit on any seat of `labels` refuses every seat, so an order is not spent on a limit message.
 * `pause` reads that limit, and `unavailable` answers for one seat when there is none.
 */
function outOfAllowance(labels: string[], { pause = accountPauseTick, unavailable = unavailableReason }: DrainDeps): (label: string) => string | null {
  const paused = pause(labels);
  return paused === null ? unavailable : () => pauseRefusal(paused);
}

/** The listener's drain. */
export const drainWhenFree = createSeatDrain();
