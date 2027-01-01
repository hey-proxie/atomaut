// @ts-check
/** The asks that wait for a lease, as `atomaut budget` lists them (HEY-306), and their words. PURE. */
import { gigabytes, isShortOfMemoryWords } from "../budget.ts";
import type { Waiter } from "../desk.types.ts";
import type { UnusedBooking, WaitingAsk } from "../index.types.ts";
import { holderWords } from "../resizing/elastic.ts";

/**
 * An ask that waits: the command `name`, its run `unit` or `service`, the `jobs` and `memoryBytes` it named, the `least` it would start with when that is under `jobs`, when it asked and how long ago, why it
 * waits, the `freeJobs` when it is short of cores, whether cores are `reserved` for it, `cannotStart`, the whole sentence said of one the runs now live hold off (HEY-395), and, when it is short of memory, who holds `unused` memory (HEY-525).
 */

const MS_PER_MINUTE = 60_000;

/** How long an ask waits for cores before the lease that holds the most is named (HEY-655). */
const HOLDER_NAMED_AFTER_MS = 600_000;

/** The whole minutes of `ms`, as `30 min`. PURE. */
export const minutesWords = (ms: number): string => `${Math.floor(ms / MS_PER_MINUTE)} min`;

const KEPT = "waits: cores are kept for";

/** Whether an ask is short of cores, as its `freeJobs` says, or held back because cores are kept for an older one, as its `reason` says. PURE. */
export const isWaitingForCores = ({ freeJobs, reason }: Pick<WaitingAsk, "freeJobs" | "reason">): boolean => freeJobs !== undefined || reason.startsWith(KEPT);

/** Whether cores given back could let an ask start: not one short of memory, as its `reason` says, or `shortOfMemory` whatever its reason names first (HEY-552), which no core frees. PURE. */
export const isHelpedByCores = ({ reason, shortOfMemory }: Pick<WaitingAsk, "reason" | "shortOfMemory">): boolean => shortOfMemory !== true && !isShortOfMemoryWords(reason);

/** Why an ask is held back by the reservation of the ask `kept`. PURE. */
export const keptWords = (kept: Pick<WaitingAsk, "name" | "unit" | "service" | "jobs" | "memoryBytes" | "waitedMs">): string =>
  `${KEPT} ${kept.name} (${holderWords(kept)}), which asked for ${askedWords(kept)} ${minutesWords(kept.waitedMs)} ago`;

/** What an ask named: its `jobs`, else its `memoryBytes`, else what is free. PURE. */
export function askedWords({ jobs, memoryBytes }: Pick<WaitingAsk, "jobs" | "memoryBytes">): string {
  if (jobs !== undefined) return `${jobs} job${jobs === 1 ? "" : "s"}`;
  return memoryBytes === undefined ? "what is free" : gigabytes(memoryBytes);
}

/** The line `atomaut budget` lists an `ask` that waits by. PURE. */
export function waitingLine(ask: WaitingAsk): string {
  const { name, waitedMs, freeJobs, least, reason, reserved, unused = [] } = ask;
  const why = freeJobs === undefined ? reason : `${freeJobs} free${least === undefined ? "" : `, ${least} would do`}`;
  const held = holderClause(ask);
  return `waiting: ${name} (${holderWords(ask)}) asked for ${askedWords(ask)} ${minutesWords(waitedMs)} ago: ${why}${reserved === true ? "; cores are kept for it" : ""}${held === null ? "" : `; ${held} cores${keepingWords(ask)}`}${unused.map(unusedWords).join("")}`;
}

/** What is said after {@link holderClause} of a `holder` that `isKeeping` what it holds (HEY-655); nothing of any other. PURE. */
export const keepingWords = ({ holder }: Pick<WaitingAsk, "holder">): string => (holder?.isKeeping === true ? " and cannot give places back" : "");

/** Who holds the most cores and how many, by the `holder` of an ask, as `eval-calibrate (HEY-654) holds 13 of 16`, once its `waitedMs` is {@link HOLDER_NAMED_AFTER_MS}; null before, and with no holder, as for one that is short of no cores. PURE. */
export function holderClause({ holder, waitedMs }: Pick<WaitingAsk, "holder" | "waitedMs">): string | null {
  if (holder === undefined || waitedMs < HOLDER_NAMED_AFTER_MS) return null;
  const { name, label, jobs, cores } = holder;
  return `${name} (${label}) holds ${jobs} of ${cores}`;
}

/** What an ask that waits is told of the lease `name`, which booked `bookedBytes` and used no more than `peakBytes`. PURE. */
const unusedWords = ({ name, bookedBytes, peakBytes }: UnusedBooking): string => `; ${name} has booked ${gigabytes(bookedBytes)} and used at most ${gigabytes(peakBytes)}`;

/** Who a waiter is by its `asker` and `service`, what its `ask` named, and how long before `now` it asked, by the `waiter`: `since` it asked, or since its `resume` did (HEY-575). PURE. */
export function namedAsk({ ask, asker, service, ...waiter }: Waiter, now: number): Omit<WaitingAsk, "reason"> {
  const { name, jobs, memoryBytes } = ask;
  const since = waiter.askedAt ?? waiter.since;
  return { name, pid: asker.pid, unit: asker.unit, ...(service !== null && { service }), ...(jobs !== undefined && { jobs }), ...(memoryBytes !== undefined && { memoryBytes }), since, waitedMs: now - since };
}
