// @ts-check
/** What the desk would give an ask now, and why memory is short for the fewest it may start with (HEY-306, HEY-552). It reads the host, the learnt peaks and the clock, and changes nothing. */
import { isElasticAsk } from "../booking/booking.ts";
import { learntWanted } from "../booking/learnt-cores.ts";
import { tokensFor } from "../budget.ts";
import type { Sizer, Waiter } from "../desk.types.ts";
import type { Ask, Look, Wanted } from "../index.types.ts";
import { cutAsk, wideSized } from "../resizing/wide.ts";
import { leastOf } from "../waiting/reservation.ts";
import { suiteLeast, suiteSized, underSuiteLeast } from "../waiting/suite-asks.ts";
import { sizedByAsk, underLeast } from "./desk-whole.ts";

/** What an ask that only waits for the host asks for. */
const NOTHING: Wanted = { jobs: 0, memoryBytes: 0 };

/** What `waiter` would be given on the host now, by `sizer`: what it is sized at, cut to the free cores when they are at least the fewest it may start with (HEY-306), and then to the cores its command was seen to use (HEY-581). */
export function wantedNow(sizer: Sizer, waiter: Waiter): Wanted {
  const look = sizer.look();
  return learntWanted(sizer.peaks(), waiter, { wanted: cutToFree(sizer, waiter, look), sample: look.sample });
}

/** What `waiter` is sized at on `look` by `sizer`, cut to the free cores as {@link wantedNow} says. */
function cutToFree(sizer: Sizer, waiter: Waiter, look: Look): Wanted {
  const sized = sizedOn(sizer, waiter, look);
  const least = leastNow(sizer, waiter);
  const { sample } = look;
  if (least === null || "unavailable" in sample) return sized;
  const free = tokensFor(waiter.asker, { ...look, sample });
  if (free < least && waiter.resumes !== undefined) return { ...sized, jobs: least };
  if (sized.jobs <= free || free < least) return sized;
  return { ...cutAsk(sizer.peaks(), waiter.ask, { sized, jobs: free }), coreCut: true };
}

/** The fewest jobs a waiter may start with now by `sizer`, by its `ask` and `since` when it has waited, or the least it `resumes` with; null when it names no count to cut, or waits only for the host (`below`). */
export function leastNow(sizer: Sizer, { ask, since, resumes, below }: Waiter): number | null {
  if (resumes !== undefined) return resumes.least ?? null;
  if (below === true) return null;
  if (ask.suite === true) return suiteLeast(ask, sizer.look().sample);
  return leastOf({ ...ask, elastic: isElasticAsk(ask) }, sizer.now() - since);
}

/** What `waiter` asks for on `look`, by `sizer`: the jobs it declared, cut to those whose booking fits the memory that is free, and the memory those jobs take (HEY-246). */
export function sizedOn(sizer: Sizer, waiter: Waiter, look: Look): Wanted {
  const { resumes, below } = waiter;
  if (below === true) return NOTHING;
  return resumes === undefined ? sizedAnew(sizer, waiter, look) : resumes.wanted;
}

/** What `waiter`, which asks anew, is sized at on `look` by `sizer`: a suite's with no fewer than its least. */
function sizedAnew(sizer: Sizer, waiter: Waiter, look: Look): Wanted {
  const { ask } = waiter;
  const peaks = sizer.peaks();
  const size = ask.wide === true ? wideSized : sizedByAsk;
  const sized = halvedIfKeeping(sizer, waiter, size(waiter, look, peaks));
  return ask.suite === true ? suiteSized(sized, { ask, least: suiteLeast(ask, look.sample), peaks }) : sized;
}

/** `sized`, cut to {@link mostKept} for a `waiter` that would keep what it is given, as `sizer` reads the host. */
function halvedIfKeeping(sizer: Sizer, waiter: Waiter, sized: Wanted): Wanted {
  const half = mostKept(sizer.look().sample, sizer.runs(), waiter.asker.unit);
  if (!isKeptOnceGiven(waiter.ask) || sized.jobs <= half) return sized;
  return waiter.ask.memoryBytes === undefined ? cutAsk(sizer.peaks(), waiter.ask, { sized, jobs: half }) : { ...sized, jobs: half };
}

/** The most cores a lease of the run `unit` may keep of the host as `sample` reads it, with `runs` live: half while another ticket is at work, and any number on an idle host or one that cannot be read (HEY-655). A run of its own is no other ticket's. PURE. */
export function mostKept(sample: Look["sample"], runs: number, unit: string | null): number {
  const others = runs - (unit === null ? 0 : 1);
  return others <= 0 || "unavailable" in sample ? Infinity : Math.max(1, Math.floor(sample.cores / 2));
}

/** Whether what is given for `ask` is kept: it names no cores, and is of `budget acquire` or runs a break check. PURE. */
const isKeptOnceGiven = (ask: Ask): boolean => isNamingNone(ask) && (ask.detached === true || ask.runsBreakCheck === true);

/** Whether `ask` names no cores by `jobs` and is neither `single`, one process's, nor a `suite`'s. PURE. */
const isNamingNone = ({ jobs, single, suite }: Ask): boolean => jobs === undefined && single !== true && suite !== true;

/** Why `waiter` is short of memory on `look` for the fewest jobs it may start with, by `sizer`, or null. */
export function underLeastOn(sizer: Sizer, waiter: Waiter, look: Look): string | null {
  const peaks = sizer.peaks();
  const least = suiteLeast(waiter.ask, look.sample);
  return underLeast(waiter, look, peaks) ?? underSuiteLeast(waiter, look, { least, peaks });
}
