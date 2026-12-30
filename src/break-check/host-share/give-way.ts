/**
 * A check that another run waits for gives way between runs of the tests (HEY-575): it starts no further run, lets those under way end, gives up its suite slot and then its lease, and takes a slot again, which under
 * a `budget run` books the lease in its turn among the suites (ADR 0043). The trials stay in memory, so they go on where they were. It never ends a check: a run that is not served is passed over, and after 15 minutes in all it gives way no more.
 */
import { setTimeout as sleep } from "node:timers/promises";

import type { OnSettled, Run, RunEnd, RunRequest } from "../index.types.ts";
import type { Gate, GaveWay, GiveWaySetup, ParkableLease, RunsEnded, Tally, Waits } from "./give-way.types.ts";

/** How long those given way to have to take what was given. */
const SERVED_WITHIN_MS = 60_000;
const LOOK_EVERY_MS = 1000;
const MINUTES_IN_ALL = 15;
const MS_PER_MINUTE = 60_000;
const MS_PER_SECOND = 1000;

const pauseFor = async (ms: number, stop: AbortSignal): Promise<void> => void (await sleep(ms, undefined, { signal: stop }));

/** The gate of a check, as `setup` says. A check with no slot and no lease of its own has nothing to give, and its runs are left as they are. */
export function gateOf(setup: GiveWaySetup): Gate {
  const gate = new GivingWay(setup);
  const hasNothing = !setup.slot.isHeld && setup.lease === null;
  return { around: (run) => (hasNothing ? run : gate.around(run)), gaveWay: () => gate.gaveWay() };
}

/** The line a report has of a check by what it `gaveWay`, or none. */
export function gaveWayNotes(gaveWay?: GaveWay): string[] {
  if (gaveWay === undefined || gaveWay.times === 0) return [];
  const often = gaveWay.times === 1 ? "once" : `${gaveWay.times} times`;
  return [`It gave way to other runs ${often}, for ${Math.round(gaveWay.ms / MS_PER_SECOND)} s in all.`];
}

/** Count the faults of a run of `total`, `earlier` of which were settled before, as they are told to `onSettled`. */
export function tallyOf(earlier: number, total: number, onSettled: OnSettled | undefined): Tally {
  let settled = earlier;
  const counted: OnSettled = (each, underWay) => {
    settled += 1;
    onSettled?.(each, underWay);
  };
  return { counted, done: () => `${settled} of ${total}` };
}

class GivingWay {
  readonly #setup: GiveWaySetup;
  /** Runs are let in one at a time. A handover that failed fails every later one too. */
  #turn: Promise<void> = Promise.resolve();
  #underWay = 0;
  #ended: RunsEnded | undefined;
  /** Those given way to in vain, which are not given way to again. */
  readonly #passedOver = new Set<string>();
  #times = 0;
  #ms = 0;

  constructor(setup: GiveWaySetup) {
    this.#setup = setup;
  }

  around(run: Run): Run {
    return async (request) => {
      this.#turn = this.#giveWayAfter(this.#turn);
      await this.#turn;
      return this.#counted(run, request);
    };
  }

  gaveWay(): GaveWay {
    return { times: this.#times, ms: this.#ms };
  }

  async #counted(run: Run, request: RunRequest): Promise<RunEnd> {
    try {
      this.#underWay += 1;
      return await run(request);
    } finally {
      this.#underWay -= 1;
      this.#ended?.();
    }
  }

  async #giveWayAfter(turn: Promise<void>): Promise<void> {
    await turn;
    await this.#giveWayIfWaited();
  }

  async #giveWayIfWaited(): Promise<void> {
    const { waiting, stop } = this.#setup;
    if (this.#isSpent() || stop.aborted) return;
    const all = await waiting();
    const who = all.filter(({ key }) => !this.#passedOver.has(key));
    if (who.length === 0) return;
    await this.#runsUnderWayEnd();
    if (!stop.aborted) await this.#handOver(who);
  }

  async #runsUnderWayEnd(): Promise<void> {
    while (this.#underWay > 0) await new Promise<void>((ended) => void (this.#ended = ended));
  }

  #isSpent(): boolean {
    return this.#ms >= MINUTES_IN_ALL * MS_PER_MINUTE;
  }

  /** Give up the slot and the lease to `who`, and take them again. The run's time stands still meanwhile. */
  async #handOver(who: readonly Waits[]): Promise<void> {
    const { say, clock, stop } = this.#setup;
    say(`break-check: gives way to ${who.map(({ name }) => name).join(", ")}`);
    clock.stop();
    const ms = await this.#lentFor(who);
    if (!stop.aborted) this.#goOn(ms);
  }

  /** How long the slot was given up to `who`. A stop ends it wherever it is, with neither a slot nor a parked lease left, and the clock goes on however it ends. */
  async #lentFor(who: readonly Waits[]): Promise<number> {
    const { clock, lease, stop } = this.#setup;
    try {
      return await this.#lend(who);
    } catch (error) {
      if (!stop.aborted) throw error;
      return 0;
    } finally {
      lease?.drop();
      clock.go();
    }
  }

  async #lend(who: readonly Waits[]): Promise<number> {
    const { slot, now = Date.now } = this.#setup;
    await slot.release();
    const since = now();
    await this.#yieldTo(who);
    return now() - since;
  }

  /** With the slot given up: give up the lease too, leave both to `who`, and take a slot again, which books the lease. */
  async #yieldTo(who: readonly Waits[]): Promise<void> {
    const { slot, stop } = this.#setup;
    await this.#parkOwnLease();
    await this.#untilServed(who);
    stop.throwIfAborted();
    await slot.take(stop);
  }

  /** Ask the lease down to few cores and park it, where the check has one to give. */
  async #parkOwnLease(): Promise<void> {
    const lease = this.#ownLease();
    if (lease === null) return;
    await this.#setup.shrink();
    await lease.park();
  }

  /** The lease, where the check can give it up: asked once the slot is released, so that only others count. */
  #ownLease(): ParkableLease | null {
    const { lease } = this.#setup;
    return lease === null || lease.isShared() ? null : lease;
  }

  /** Wait until none of `who` waits any more, at most a minute, and pass over from now on those who still do. */
  async #untilServed(who: readonly Waits[]): Promise<void> {
    const { stop, now = Date.now, pause = pauseFor } = this.#setup;
    const until = now() + SERVED_WITHIN_MS;
    let unserved = await this.#stillWaiting(who);
    while (unserved.length > 0 && now() < until) {
      await pause(LOOK_EVERY_MS, stop);
      unserved = await this.#stillWaiting(unserved);
    }
    for (const { key } of unserved) this.#passedOver.add(key);
  }

  async #stillWaiting(who: readonly Waits[]): Promise<readonly Waits[]> {
    const { waiting, stop } = this.#setup;
    stop.throwIfAborted();
    const now = await waiting();
    const keys = new Set(now.map(({ key }) => key));
    return who.filter(({ key }) => keys.has(key));
  }

  /** Count a handover of `ms`, and say that the trials go on. */
  #goOn(ms: number): void {
    const { say, done } = this.#setup;
    this.#times += 1;
    this.#ms += ms;
    say(`break-check: goes on after ${Math.round(ms / MS_PER_SECOND)} s, ${done()} done`);
    if (this.#isSpent()) say(`break-check: has given way for ${MINUTES_IN_ALL} minutes in all, so it finishes without giving way again`);
  }
}
