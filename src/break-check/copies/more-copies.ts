/** How many copies of a break check may run, by what they use (HEY-533). PURE. */
import type { Needed, Seen } from "./more-copies.types.ts";

/** The looks in a row, each under half of the cores held, after which the copies wait. */
export const LOOKS_TO_WAIT = 2;
/** The demand of a copy is counted as at least this. */
const LEAST_DEMAND = 0.02;
/** A copy is counted as holding at least this. */
const LEAST_BYTES = 256 * 1024 ** 2;
const PER_CORE = 8;
const IN_ALL = 64;

/** The looks in a row that found the copies asking for less than half of the cores `held`, after `lowLooks` of them and a look that finds `demand`. */
export const lowLooksAfter = (lowLooks: number, demand: number, held: number): number => (demand < held / 2 ? lowLooks + 1 : 0);

/** The copies that may run while they wait, by `seen`: twice those running, no more than would ask for half of the cores held at the average demand now, and no more than `mostCopies`. */
export function mayRunOf(seen: Seen): number {
  const { running, demand, held } = seen;
  const average = Math.max(LEAST_DEMAND, demand / running);
  return Math.min(2 * running, Math.floor(held / 2 / average), mostCopies(seen));
}

/** The most copies that the fixed bounds of the cores `held` allow and their memory holds, at `bookedBytesPerCore` for each and `mostBytes` for a copy. */
export function mostCopies({ held, mostBytes, bookedBytesPerCore }: Pick<Seen, "held" | "mostBytes" | "bookedBytesPerCore">): number {
  const fitting = Math.floor((held * bookedBytesPerCore) / Math.max(mostBytes, LEAST_BYTES));
  return Math.min(fitting, PER_CORE * held, IN_ALL);
}

/** The cores that cover what the copies ask for and hold: the `demand` rounded up plus one, or those whose `bookedBytesPerCore` hold the `bytes`. Not capped by the cores held. */
export function coverOf({ demand, bytes, bookedBytesPerCore }: Needed): number {
  const forMemory = bookedBytesPerCore > 0 ? Math.ceil(bytes / bookedBytesPerCore) : 0;
  return Math.max(Math.ceil(demand) + 1, forMemory);
}

/**
 * The cores that the `running` copies need to stay within `mostCopies`: what a lease keeps while faults wait that no more copies can take. Each copy is counted at `mostBytes`, the most one was seen to hold,
 * against the `bookedBytesPerCore`.
 */
export function coresFor({ running, mostBytes, bookedBytesPerCore }: Pick<Seen, "running" | "mostBytes" | "bookedBytesPerCore">): number {
  const forCopies = Math.ceil(running / PER_CORE);
  const forMemory = bookedBytesPerCore > 0 ? Math.ceil((running * Math.max(mostBytes, LEAST_BYTES)) / bookedBytesPerCore) : 0;
  return Math.max(forCopies, forMemory);
}
