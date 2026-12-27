// @ts-check
/** What a command is given as a whole, whatever jobs it could have (HEY-434, HEY-467): a `single` process takes its whole peak, and a command whose total was learnt is given it on any number of free cores. PURE. */
import { isTakingLearntTotal, learntTotal, totalBooking } from "./booking.ts";
import { BYTES_PER_GB, heldToHost, singleBytes } from "./budget.ts";
import type { Sizing } from "./desk.types.ts";
import type { Ask, Budget, Wanted } from "./index.types.ts";

/** What the lone job of an empty ledger is given of the `perJob` bytes it takes: the `memoryBytes` its budget has when that is less, though not under a gigabyte, so that it waits rather than start in none (HEY-249). PURE. */
export const loneBytes = (perJob: number, { memoryBytes }: Budget): number => Math.min(perJob, Math.max(memoryBytes, BYTES_PER_GB));

/** What `ask` is given as a whole on what `sizing` says; null for one sized by its jobs. PURE. */
export function wholeCommand(ask: Ask, sizing: Sizing): Wanted | null {
  if (ask.single === true) return { jobs: 1, ...singleBooking(ask, sizing) };
  if (!isTakingLearntTotal(sizing.peaks, ask)) return null;
  return { jobs: Math.max(1, sizing.budget.jobs), ...learntBooking(learntTotal(sizing.peaks, ask)!, sizing) };
}

/** The memory of a `single` process of `ask`: what it names, else what its command was measured to take in all, else a small figure that fits the room of `sizing`. PURE. */
function singleBooking(ask: Ask, sizing: Sizing): Pick<Wanted, "memoryBytes" | "allowedBytes"> {
  if (ask.memoryBytes !== undefined) return totalBooking(sizing.peaks, ask, { total: ask.memoryBytes, jobs: 1 });
  const learnt = learntTotal(sizing.peaks, ask);
  return learnt === undefined ? { memoryBytes: singleBytes(sizing.room) } : learntBooking(learnt, sizing);
}

/** A learnt `total`: held to what the host of `look` could ever give, and, for the lone lease of an empty ledger, to what its `budget` has. PURE. */
function learntBooking(total: number, { budget, look }: Sizing): Pick<Wanted, "memoryBytes"> {
  const held = heldToHost(total, look.sample);
  return { memoryBytes: look.ledger.length === 0 ? loneBytes(held, budget) : held };
}
