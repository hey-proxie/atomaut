// @ts-check
/**
 * The figures behind "could hold" (HEY-528): how many of the free cores the live leases could hold at a look, and how long the oldest `could hold` line has stood. A lease is `wide`, which the board resizes, or
 * `fixed`, which it cannot; an elastic one that asks for itself counts as fixed. Only {@link CouldHoldWatch} keeps anything: since when each line stands.
 */
import { isWide, tokensLeft } from "../booking/ledger.ts";
import { reserveOf } from "../budget.ts";
import type { Lease, Look, ReadLook } from "../index.types.ts";
import type { ByLease, CouldHold, CouldHoldSeen } from "./could-hold.types.ts";
import { couldHoldOf } from "./elastic.ts";

const MS_PER_SECOND = 1000;

/** The free cores on `look` that the wide leases, and the others, could hold: never more than are free after the reserve, and none unless the host is calm. PURE. */
export function freeCoresCouldHold(look: Look): ByLease {
  const { sample, state, ledger, runCores } = look;
  if ("unavailable" in sample || state?.state !== "calm") return { wide: 0, fixed: 0 };
  const read: ReadLook = { ...look, sample };
  const free = Math.max(0, tokensLeft(ledger, sample, runCores) - reserveOf(sample).tokens);
  const couldTake = (lease: Lease): number => (lease.single === true || lease.parked !== undefined || lease.lent !== undefined ? 0 : Math.max(0, couldHoldOf(lease, read) - lease.jobs));
  const sum = (leases: readonly Lease[]): number => Math.min(free, leases.reduce((all, lease) => all + couldTake(lease), 0));
  return { wide: sum(ledger.filter(isWide)), fixed: sum(ledger.filter((lease) => !isWide(lease))) };
}

export class CouldHoldWatch {
  /** When each lease that is said to hold too little was first said to, by its id. */
  #since: ReadonlyMap<string, number> = new Map();

  /** The figures of what is seen at a look: the `look`, its `small` leases and the time `now`. */
  look({ look, small, now }: CouldHoldSeen): CouldHold {
    this.#since = new Map(small.map(({ id }) => [id, this.#since.get(id) ?? now]));
    return { cores: freeCoresCouldHold(look), seconds: this.#oldest(look, now) };
  }

  /** How long the oldest line of a wide and of a fixed lease of `look` has stood at `now`. */
  #oldest(look: Look, now: number): ByLease {
    const wide = new Set(look.ledger.filter(isWide).map(({ id }) => id));
    const ages = [...this.#since].map(([id, since]) => ({ isOfWide: wide.has(id), seconds: (now - since) / MS_PER_SECOND }));
    const oldest = (lines: typeof ages): number => Math.max(0, ...lines.map(({ seconds }) => seconds));
    return { wide: oldest(ages.filter(({ isOfWide }) => isOfWide)), fixed: oldest(ages.filter(({ isOfWide }) => !isOfWide)) };
  }
}
