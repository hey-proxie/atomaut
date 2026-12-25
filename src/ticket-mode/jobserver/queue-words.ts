// @ts-check
/**
 * What would let a queued ask start, in words (HEY-395): said in the first line of the wait and, for one the runs now live hold off, by `check_in`. PURE.
 *
 * IT IS TOLD, NOT REFUSED: runs end, and an ask may be meant to wait. These words change nothing about who is given cores.
 */
import { serviceTokens, unleasedServices } from "../host-pressure/services.ts";
import { type Asker, type Look, type ReadLook, reserveOf, tokensFor } from "./budget.ts";
import { type LeastOf, leastOf, PASSED_OVER_MS } from "./reservation.ts";
import { minutesWords } from "./waiting.ts";

/** What of an ask words its wait. `detached` is an `acquire`, which has no `--elastic`. `memoryJobs` is how many of its jobs the free memory holds now: an ask with no `--min-jobs` is granted on those (HEY-246). */
export type QueuedAsk = LeastOf & Readonly<{ detached?: boolean; memoryJobs?: number }>;

/** The whole `sentence` for a queued ask and, when it cannot start while the runs now live are live, the clause that says so (`stuck`). */
export type QueueWords = Readonly<{ sentence: string; stuck: string | null }>;

/** The fewest jobs an ask starts with when it is made (`need`), the fewest it ever will (`leastEver`), what can start now (`free`), and what could once every lease had ended (`capacity`); `byMemory` says memory cut `need`. */
type Figures = Readonly<{ need: number; leastEver: number; free: number; capacity: number; byMemory: boolean }>;

/** Whether the cores are why a `reason` says to wait. PURE. */
export const isShortOfCpu = (reason: string): boolean => reason.startsWith("waits for CPU");

/** What an ask is told as it starts to wait, `held` being why it does and `words` its {@link queueWords}: what would let it start when it is short of cores, else `held`, followed by why it cannot start when it cannot. PURE. */
export function waitingReason(held: string, words: QueueWords | null): string {
  if (words === null) return held;
  if (isShortOfCpu(held)) return words.sentence;
  return words.stuck === null ? held : `${held}; ${words.stuck}`;
}

/** What `asker` is told while its `ask` is short of cores on `look`, or null when the cores it needs are there. */
export function queueWords(asker: Asker, ask: QueuedAsk, look: Look): QueueWords | null {
  const { sample } = look;
  if ("unavailable" in sample) return null;
  const read = { ...look, sample };
  const figures = figuresOf(asker, ask, read);
  if (figures.need <= figures.free) return null;
  const inTheWay = holdersWords(figures, read);
  if (inTheWay === "") return null;
  const stuck = stuckClause(ask, figures);
  const clauses = [`${subjectWords(ask.jobs ?? figures.need, figures)} ${inTheWay}`, `${figures.free} can start now`, stuck ?? laterClause(figures)];
  return { sentence: clauses.filter((clause) => clause !== null).join("; "), stuck };
}

/** The {@link Figures} of the `ask` of `asker` on `look`. PURE. */
function figuresOf(asker: Asker, ask: QueuedAsk, look: ReadLook): Figures {
  const fewest = leastOf(ask, 0) ?? 1;
  const fits = ask.minJobs === undefined ? (ask.memoryJobs ?? fewest) : fewest;
  const sample = { ...look.sample, services: unleasedServices(look.ledger, look.sample.services) };
  return {
    need: Math.min(fewest, fits),
    leastEver: Math.min(leastOf(ask, PASSED_OVER_MS) ?? 1, fits),
    free: tokensFor(asker, look),
    capacity: tokensFor(asker, { ...look, sample, ledger: [] }),
    byMemory: fits < fewest,
  };
}

/** How many of the cores held by the live `runs` and the services of `sample`, and by the leases of `ledger`, the ask needs beyond `capacity` and `free` to make its `need`: each said when it is in the way. PURE. */
function holdersWords({ need, free, capacity }: Figures, { sample, ledger, runs }: ReadLook): string {
  const held = runs + serviceTokens(unleasedServices(ledger, sample.services));
  const leased = ledger.reduce((sum, lease) => sum + lease.jobs, 0);
  const fromHeld = need > capacity ? need - (sample.cores - reserveOf(sample).tokens - held) : 0;
  const fromLeased = Math.min(need, capacity) - free;
  const parts = [
    fromHeld > 0 ? `${fromHeld} of the ${coresWords(held)} that live runs and services hold` : null,
    fromLeased > 0 ? `${fromLeased} of the ${coresWords(leased)} that leases hold` : null,
  ];
  return parts.filter((part) => part !== null).join(" and ");
}

const coresWords = (count: number): string => `${count} core${count === 1 ? "" : "s"}`;

/** The asked `jobs`, of which `need` must start together, as `byMemory` or the ask says, and the verb. PURE. */
function subjectWords(jobs: number, { need, byMemory }: Figures): string {
  if (jobs === 1) return "1 job needs";
  const why = byMemory ? `fit${need === 1 ? "s" : ""} in memory` : "at least";
  return `${jobs} jobs${need < jobs ? ` (${need} ${why})` : ""} need`;
}

/** That an ask whose `leastEver` is over the `capacity` cannot start while the runs now live are live, and what would, or null when it can; a `detached` one is not told of `--elastic`. PURE. */
function stuckClause({ detached }: QueuedAsk, { leastEver, capacity }: Figures): string | null {
  if (leastEver <= capacity) return null;
  const fits = capacity === 1 ? "1" : `${capacity} or fewer`;
  return `this cannot start while the runs now live are live: ask for ${fits}${detached === true ? "" : ", or use --elastic"}`;
}

/** When an ask whose `need` is over the `capacity` may start on `leastEver` jobs, or null for one that need not. PURE. */
function laterClause({ need, leastEver, capacity }: Figures): string | null {
  return need > capacity && leastEver < need ? `it may start on ${leastEver} or more once it has waited ${minutesWords(PASSED_OVER_MS)}` : null;
}
