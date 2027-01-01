// @ts-check
/**
 * What the jobserver does for a test suite (HEY-552): the least cores it starts on, its turn among suites, and the ask of a `budget run` whose lease was not asked for as a suite's. PURE, but for `notePassed`, which marks the
 * `patience` of the asks passed.
 *
 * A SUITE STARTS ON THE CORES THAT ARE FREE, AT LEAST ITS LEAST, and all above that is lent from the start: its `elastic` record says it started on its least and gives back down to it, so the next suite has cores at the next look.
 *
 * AMONG SUITES THE ONE THAT ASKED FIRST IS ASKED FIRST at every change, within the two groups of HEY-523. A later one that fits what it cannot use starts, until it has been passed over for {@link SUITE_PASSED_MS}; from
 * then what is freed is kept for it. One that cannot start while the live leases stay, that has been short of memory for long (`canStart`), or whose memory no lease's end would free, holds nobody back.
 */
import { present } from "../../../lib/present.ts";
import type { Peaks } from "../../host-pressure/resource-use/peaks.types.ts";
import { unleasedServices } from "../../host-pressure/resource-use/services.ts";
import type { Sample } from "../../host-pressure/sample.types.ts";
import { cutTo, isTakingLearntTotal, roomNeededFor } from "../booking/booking.ts";
import { isWide } from "../booking/ledger.ts";
import { budgetFor, memoryWait, reserveOf } from "../budget.ts";
import type { Reply, Waiter } from "../desk.types.ts";
import { roomFor } from "../desk/desk-whole.ts";
import type { Ask, Lease, Look, WaitingAsk,Wanted } from "../index.types.ts";
import { holderWords } from "../resizing/elastic.ts";
import { bookedAgain } from "./parking.ts";
import { resumedAs, resumedSize, resumption } from "./resumed-lease.ts";
import type { LeaseNeeds, Rank, SuiteAsked, SuiteSizing, WaiterTest } from "./suite-asks.types.ts";
import { minutesWords } from "./waiting.ts";

/**
 * The fewest cores a suite starts on, so that it is no slower than it was two at a time. Read from `atomaut_suite_slot_held_seconds` and `atomaut_suite_slot_holder_cores` on ai-server, 2026-12-27T20:00Z to
 * 2026-12-28T20:00Z: the mean cores of a `check:changed` hold were 2.34 at the median, 3.08 at p75 and 4.15 at p90, and of all minutes a slot was held the holder used 3 cores or fewer in 83%. What a suite uses above
 * this it gets as a loan.
 */
export const SUITE_LEAST_CORES = 3;

/** How long later suites may start past one that asked before them, in all. */
export const SUITE_PASSED_MS = 300_000;

/** Whether the suite whose `patience` this is has been passed over for all the time it may be, at `now`. PURE. */
export const isPassedEnough = ({ patience }: Waiter, now: number): boolean => now - (patience.passedAt ?? now) >= SUITE_PASSED_MS;

/** Note at `now` that the ask `granted` starts past each suite before it in `inOrder`, the asks in serving order. */
export function notePassed(granted: Waiter, inOrder: readonly Waiter[], now: number): void {
  const before = inOrder.slice(0, inOrder.indexOf(granted));
  const suites = before.filter(isWaitingSuite);
  for (const each of suites) each.patience.passedAt ??= now;
}

/** `ask` as the desk keeps a suite's: one that names jobs may start on its least of them on the host of `sample`, and on no fewer. Where its caller named no least, that one is marked the desk's (`isLeastOurs`). Any other ask is itself. PURE. */
export const asSuite = (ask: Ask, sample: Sample): Ask =>
  (ask.suite !== true || ask.jobs === undefined ? ask : { ...ask, minJobs: suiteLeast(ask, sample), ...(ask.minJobs === undefined && { isLeastOurs: true as const }) });

/** The least cores of a suite on the host of `sample`: {@link SUITE_LEAST_CORES}, or a larger `minJobs`, but never over the most a run could be given there, nor over the `jobs` it named, and 1 for one `single` process. PURE. */
export function suiteLeast({ jobs = Infinity, minJobs = 0, single }: LeaseNeeds, sample: Sample): number {
  if (single === true) return 1;
  const most = "unavailable" in sample ? sample.cores : sample.cores - 1 - reserveOf(sample).tokens;
  const usual = Math.min(SUITE_LEAST_CORES, Math.max(1, most));
  return Math.min(jobs, Math.max(minJobs, usual));
}

/** When an ask made at `now` was first made: what a `suite` one says of itself in `askedAt`, so a restart of the board costs it no turn, unless that is later than `now`. PURE. */
export const askedSince = ({ suite, askedAt = Infinity }: Pick<Ask, "suite" | "askedAt">, now: number): number => (suite === true && askedAt <= now ? askedAt : now);

/** Whether a waiter's `ask` is for a suite that waits to start: one that only waits for the host to be calm, `below` a suite already running under its lease, is not. PURE. */
export const isWaitingSuite = ({ ask, below }: Waiter): boolean => ask.suite === true && below !== true;

/** `waiters`, already in their groups by `rank`, with the suites among them in the order they asked, each group's together. PURE. */
export function suitesInTurn(waiters: readonly Waiter[], rank: Rank): Waiter[] {
  const suites = waiters.filter(isWaitingSuite).toSorted((a, b) => rank(a) - rank(b) || a.since - b.since);
  let next = 0;
  return waiters.map((waiter) => (isWaitingSuite(waiter) ? present(suites[next++], "a suite for each place of one") : waiter));
}

/** The first suite among `inOrder`, the asks in serving order, whose turn comes before that of `waiter` and that no later one may pass now (`isKeptFor`), when `waiter` is a suite. PURE. */
export function suiteAhead(waiter: Waiter, inOrder: readonly Waiter[], isKeptFor: WaiterTest): Waiter | undefined {
  if (!isWaitingSuite(waiter)) return undefined;
  const at = inOrder.indexOf(waiter);
  return inOrder.slice(0, at === -1 ? inOrder.length : at).find((each) => isWaitingSuite(each) && isKeptFor(each));
}

/** Why a suite waits its turn behind the ask `first`. PURE. */
export const turnWords = (first: Pick<WaitingAsk, "name" | "unit" | "service" | "waitedMs">): string =>
  `waits its turn behind ${first.name} (${holderWords(first)}), which asked ${minutesWords(first.waitedMs)} ago and has been passed over for ${minutesWords(SUITE_PASSED_MS)}: what is freed is kept for it`;

/** `sized`, what a suite's `ask` asks for, with no fewer jobs and workers than its `least`, and the memory of them by the `peaks` where that is booked for each. PURE. */
export function suiteSized(sized: Wanted, { ask, least, peaks }: SuiteSizing): Wanted {
  const { jobs, workers } = sized;
  const raised = { ...sized, jobs: Math.max(jobs, least), ...(workers !== undefined && { workers: Math.max(workers, least) }) };
  if ((workers ?? jobs) >= least || isTotal(peaks, ask)) return raised;
  return { ...withoutAllowed(raised), ...cutTo(peaks, ask, { jobs: least, basis: least }) };
}

/** `wanted` with no word of what it is allowed beyond what is booked. PURE. */
function withoutAllowed(wanted: Wanted): Wanted {
  const { jobs, memoryBytes, coreCut, workers } = wanted;
  return { jobs, memoryBytes, ...(coreCut !== undefined && { coreCut }), ...(workers !== undefined && { workers }) };
}

/** Whether the memory of `ask` is one total, whatever its jobs: one `single` process, a total it named with no jobs, or a learnt one, by the `peaks`. PURE. */
const isTotal = (peaks: Peaks, ask: Ask): boolean => ask.single === true || (ask.jobs === undefined && ask.memoryBytes !== undefined) || isTakingLearntTotal(peaks, ask);

/** Why the suite of `waiter`, which names no jobs, is short of memory on `look` for its `least`, by the `peaks`, or null. One that names jobs is judged as any ask with a `--min-jobs` (`underLeast`). PURE. */
export function underSuiteLeast(waiter: Waiter, look: Look, { least, peaks }: Omit<SuiteSizing, "ask">): string | null {
  const { ask, resumes } = waiter;
  const isJudgedElsewhere = ask.jobs !== undefined || resumes !== undefined || !isWaitingSuite(waiter);
  if (isJudgedElsewhere || "unavailable" in look.sample || isTotal(peaks, ask)) return null;
  const budget = budgetFor(waiter.asker, look);
  const room = roomFor(budget, look);
  const needed = roomNeededFor(peaks, ask, { jobs: least, basis: Math.max(least, budget.jobs), ledger: look.ledger });
  return needed <= room ? null : memoryWait(needed, room, unleasedServices(look.ledger, look.sample.services));
}

/** The least cores a lease has as a suite on the host of `sample`, by the jobs its command `asked`, its `elastic` least and whether it is `single`. PURE. */
export const leaseLeast = ({ asked, single, elastic }: Lease, sample: Sample): number => suiteLeast({ jobs: asked, minJobs: elastic?.least, single }, sample);

/**
 * The ask that books the parked `lease` again as a suite's, made `since` then, which `reply` is told of: what it had, raised to the least where its command named no cores, by the `peaks` on the host of `sample`.
 * It may take fewer cores than that, down to its least, unless it comes back whole (`resumed-lease.ts`, HEY-576). It is not put in front as a resume is: it waits its turn. PURE.
 */
export function suiteWaiter(lease: Lease, reply: Reply, { since, sample, peaks }: SuiteAsked): Waiter {
  const { pid, name, command, unit, service = null, asked, single } = lease;
  const { memoryBytes: hadBytes } = present(lease.parked, "what the parked lease had");
  const had = resumedSize(lease);
  const least = leaseLeast(lease, sample);
  const isRaised = had < least && asked === undefined && single !== true;
  const jobs = isRaised ? least : had;
  const ask: Ask = { pid, name, ...(command !== undefined && { command }), suite: true, wide: true };
  const needed = isRaised && !isWide(lease) ? cutTo(peaks, ask, { jobs, basis: jobs }).memoryBytes : hadBytes;
  const resumes = resumption(lease, { jobs, memoryBytes: Math.max(hadBytes, needed) }, least);
  return { ask, asker: { unit, pid }, reply, since, service, patience: { from: since }, resumes };
}

/** The ask of the process `pid` of a lease, named `name`, of `unit` or `service`, whose suite runs beside another under it, that waits only for the host: it books nothing. `since` is when it asked, and `reply` is told. PURE. */
export function besideWaiter({ pid, name, unit, service }: Lease, reply: Reply, since: number): Waiter {
  return { ask: { pid, name, suite: true }, asker: { unit, pid }, reply, since, service: service ?? null, patience: { from: since }, below: true };
}

/** The parked `lease` booked as a suite's with the `jobs` and `memoryBytes` it is given, its `least` cores its own and the rest lent. PURE. */
export function bookedAsSuite(lease: Lease, { jobs, memoryBytes }: Wanted, least: number): Lease {
  const booked = { ...bookedAgain(lease), jobs, memoryBytes };
  const allowed = booked.allowedBytes === undefined ? {} : { allowedBytes: Math.max(booked.allowedBytes, memoryBytes) };
  const resumed = resumedAs({ ...booked, ...allowed }, { had: resumedSize(lease), least });
  return lentAbove(resumed, Math.min(least, jobs));
}

/** `lease` as a suite's that starts on `least` cores: what it holds above them is lent, unless its command made scopes of its own, which keeps all its cores. One that booked what it was seen to use may then use its least (HEY-581). PURE. */
export function lentAbove(lease: Lease, least: number): Lease {
  const suite = { ...lease, suite: least };
  if (lease.elastic === undefined || lease.coresUsed?.hasParts === true) return suite;
  const most = lease.learnt === undefined ? {} : { most: Math.max(lease.elastic.most ?? least, least) };
  return { ...suite, elastic: { ...lease.elastic, ...most, startedJobs: least, least } };
}
