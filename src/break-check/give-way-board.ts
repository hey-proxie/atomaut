/**
 * What a check that gives way (HEY-575) acts on: the runs that wait for a slot or for cores, the lease it parks on the board and books again, and its suite slot.
 */
import { attempt, attemptAsync } from "../lib/attempt.ts";
import type { SlotRelease } from "../suite-slots/suite-slot-hold.types.ts";
import { holdSuiteSlot, isOwnSlot } from "../suite-slots/suite-slot-hold-program.ts";
import { waitersIn } from "../suite-slots/suite-slot-record.ts";
import type { JobserverClient, WaitingAsk } from "../ticket-mode/jobserver/index.types.ts";
import type { Condition, Connect, ParkableLease, Slot, Waits, Watching, WhoWaits } from "./give-way.types.ts";

/** An ask of the board counts once it has waited this long: a lease is called back at 60 seconds (HEY-526), so this is for what that did not serve. */
const ASK_COUNTS_AFTER_MS = 90_000;
const ASKS_READ_EVERY_MS = 5000;
/** The connection that parked the lease, and one more where that one is lost. */
const RESUME_TRIES = 2;

/**
 * Who waits now: the records in `slotFolder` at once (null when the slot is not the check's own), and the asks of the board over `connect` that have waited long (null outside a `budget run`), read at most every
 * 5 seconds by the clock `now`.
 */
export function whoWaits({ slotFolder, connect, now = Date.now }: Watching): WhoWaits {
  let asks: readonly Waits[] = [];
  let readAt = -Infinity;
  return async () => {
    if (connect !== null && now() - readAt >= ASKS_READ_EVERY_MS) {
      readAt = now();
      asks = await longAsks(connect);
    }
    return [...slotWaiters(slotFolder), ...asks];
  };
}

const slotWaiters = (folder: string | null): Waits[] =>
  (folder === null ? [] : waitersIn(folder).map(({ pid, startTime, label }) => ({ key: `slot ${pid} ${startTime}`, name: label })));

/** The asks of the board over `connect` that have waited long, none where it does not answer. */
async function longAsks(connect: Connect): Promise<Waits[]> {
  const read = await attemptAsync(async () => {
    using client = await connect();
    const { waiting = [] } = await client.budget(process.pid);
    return waiting;
  });
  return read.ok ? read.value.filter(({ waitedMs }) => waitedMs >= ASK_COUNTS_AFTER_MS).map(askWaits) : [];
}

const askWaits = ({ name, unit, since }: WaitingAsk): Waits => ({ key: `ask ${name} ${unit} ${since}`, name });

/** The lease of the process `pid`, parked and booked again over connections of `connect`; `isShared` says whether something else computes under it. */
export function leaseOf(pid: number, connect: Connect, isShared: Condition): ParkableLease {
  const lease = new HandedLease(pid, connect);
  return { isShared, park: () => lease.park(), resume: (stop) => lease.resume(stop), drop: () => lease.drop() };
}

class HandedLease {
  readonly #pid: number;
  readonly #connect: Connect;
  /** The connection that parked the lease, which stays open until `resume` has answered: the board books a parked lease again as soon as it closes. */
  #client: JobserverClient | null = null;

  constructor(pid: number, connect: Connect) {
    this.#pid = pid;
    this.#connect = connect;
  }

  async park(): Promise<boolean> {
    const parked = await attemptAsync(async () => {
      const client = await this.#connected();
      return client.park(this.#pid);
    });
    const isParked = parked.ok && parked.value.ok;
    if (!isParked) this.drop();
    return isParked;
  }

  /** Wait until the lease is booked again, however long that takes, or `stop` says so. With no board there is nothing to wait for. */
  async resume(stop: AbortSignal): Promise<void> {
    await this.#resumedOrStopped(stop);
    stop.throwIfAborted();
  }

  drop(): void {
    attempt(() => this.#client?.close());
    this.#client = null;
  }

  async #resumedOrStopped(stop: AbortSignal): Promise<void> {
    const drop = (): void => this.drop();
    try {
      stop.addEventListener("abort", drop);
      await this.#resumed(stop);
    } finally {
      stop.removeEventListener("abort", drop);
      this.drop();
    }
  }

  async #resumed(stop: AbortSignal): Promise<void> {
    for (let tries = 0; tries < RESUME_TRIES && !stop.aborted; tries += 1) {
      if (await this.#isAnswered()) return;
    }
  }

  /** Whether `resume` was answered over this connection; a lost one is closed, and the next try makes another. */
  async #isAnswered(): Promise<boolean> {
    const resumed = await attemptAsync(async () => {
      const client = await this.#connected();
      return client.resume(this.#pid, () => {});
    });
    if (!resumed.ok) this.drop();
    return resumed.ok;
  }

  async #connected(): Promise<JobserverClient> {
    this.#client ??= await this.#connect();
    return this.#client;
  }
}

/** The suite slot that `release` gives up, and that is taken again with no time limit. */
export function slotOf(release: SlotRelease): Slot {
  let held = release;
  return {
    isHeld: isOwnSlot(release),
    release: async () => held(),
    take: async (stop) => void (held = await holdSuiteSlot({ label: "break-check", signal: stop })),
  };
}
