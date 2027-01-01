// @ts-check
/** module: each allowance a service says is spent: its calls are refused until it returns, and no other's */
import type { CallRefusal, Clock, HoldsOf, OutsideService, PoolHold, PoolHolds } from "../outside-client.types.ts";
import type { Held, InARow } from "./pool-holds.types.ts";

/** How long after the reset the service gave a pool's calls are made again, in ms. */
export const RESET_GRACE_MS = 2000;
/** How long a limit that gives no reset holds the first time, doubled at each refusal in a row, in ms. */
export const UNTIMED_HOLD_MS = 60_000;
/** The longest a limit that gives no reset holds, in ms. */
export const UNTIMED_HOLD_MAX_MS = 15 * 60_000;
/** The furthest ahead a reset is believed, in ms: both allowances are hourly, so a later one is wrong, and would stop the board's reads. */
export const RESET_BELIEVED_MS = 65 * 60_000;

export function holdsByService(now: Clock): HoldsOf {
  const holds = new Map<OutsideService, PoolHolds>();
  return (service) => holds.get(service) ?? holds.set(service, new ServiceHolds(now)).get(service) as PoolHolds;
}

/** The holds of one service's allowances, on the clock it is given. */
class ServiceHolds implements PoolHolds {
  readonly #limits = new Map<string, Held>();
  readonly #now: Clock;

  holding = (pool = ""): PoolHold | null => {
    const held = this.#limits.get(pool);
    return held !== undefined && this.#now() < held.until ? held : null;
  };
  limited = (pool: string, refusal: CallRefusal): PoolHold => {
    const standing = this.holding(pool);
    const inARow = this.#inARow(pool, standing);
    const until = Math.max(untilOf(refusal, { now: this.#now(), inARow }), standing?.until ?? 0);
    const held = { until, refusal, inARow, isUsedUp: standing?.isUsedUp === true || isHourSpent(refusal, this.#now()) };
    this.#limits.set(pool, held);
    return held;
  };
  answered = (pool: string | undefined): boolean => this.holding(pool) === null && this.#limits.delete(pool ?? "");

  constructor(now: Clock) {
    this.#now = now;
  }

  /** Which refusal in a row this one of `pool` is: calls refused while a hold is `standing` are one refusal with it. */
  #inARow(pool: string, standing: PoolHold | null): number {
    const before = this.#limits.get(pool)?.inARow ?? 0;
    return standing === null ? before + 1 : before;
  }
}

/**
 * Whether a refusal shows an hour's allowance with nothing left at `now`: it `isSpent`, its `reset` is one to believe and its `pool` is not search's, which is counted by the minute. PURE.
 */
function isHourSpent({ isSpent, pool, reset }: CallRefusal, now: number): boolean {
  return isSpent === true && pool !== "search" && isBelieved(reset, now);
}

/** Whether a `reset` is one to believe at `now`: ahead, and no further than an hour's window allows. PURE. */
function isBelieved(reset: number | null, now: number): reset is number {
  return reset !== null && reset > now && reset - now <= RESET_BELIEVED_MS;
}

/** When the calls of a pool that met a limit at `now`, the `inARow`th in a row, are made again: after its `reset`, when that is one to believe, else after a wait that doubles. PURE. */
function untilOf({ reset }: CallRefusal, { now, inARow }: InARow): number {
  if (isBelieved(reset, now)) return reset + RESET_GRACE_MS;
  return now + Math.min(UNTIMED_HOLD_MS * 2 ** (inARow - 1), UNTIMED_HOLD_MAX_MS);
}
