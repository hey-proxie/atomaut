/**
 * What a check that gives way (HEY-575) acts on: the runs that wait to start a suite or for cores, the lease it parks on the board, and its suite slot, whose taking books the lease again.
 */
import { attempt, attemptAsync } from "../../lib/attempt.ts";
import type { SlotRelease } from "../../suite-slots/suite-slot-hold.types.ts";
import { holdSuiteSlot, isOwnSlot } from "../../suite-slots/suite-slot-hold-program.ts";
import { waitersIn } from "../../suite-slots/suite-slot-record.ts";
import type { JobserverClient, WaitingAsk } from "../../ticket-mode/jobserver/index.types.ts";
import type { Condition, Connect, ParkableLease, Slot, Waits, Watching, WhoWaits } from "./give-way.types.ts";

/** An ask of the board counts once it has waited this long: a lease is called back at 60 seconds (HEY-526), so this is for what that did not serve. */
const ASK_COUNTS_AFTER_MS = 90_000;
const ASKS_READ_EVERY_MS = 5000;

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

/** The lease of the process `pid`, parked over a connection of `connect`; `isShared` says whether something else computes under it. */
export function leaseOf(pid: number, connect: Connect, isShared: Condition): ParkableLease {
  const lease = new HandedLease(pid, connect);
  return { isShared, park: () => lease.park(), drop: () => lease.drop() };
}

class HandedLease {
  readonly #pid: number;
  readonly #connect: Connect;
  /** The connection that parked the lease, which stays open until `drop`: the board books a parked lease again, with no turn among the suites, as soon as it closes. */
  #client: JobserverClient | null = null;

  constructor(pid: number, connect: Connect) {
    this.#pid = pid;
    this.#connect = connect;
  }

  async park(): Promise<boolean> {
    const parked = await attemptAsync(async () => {
      this.#client = await this.#connect();
      return this.#client.park(this.#pid);
    });
    const isParked = parked.ok && parked.value.ok;
    if (!isParked) this.drop();
    return isParked;
  }

  drop(): void {
    attempt(() => this.#client?.close());
    this.#client = null;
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
