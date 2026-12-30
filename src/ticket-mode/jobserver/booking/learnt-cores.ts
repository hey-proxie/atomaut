// @ts-check
/**
 * The cores an ask that named none books: what its command was seen to use (HEY-581, `docs/adr/0044-a-command-that-names-no-cores-books-what-it-was-seen-to-use.md`). PURE.
 *
 * ONLY THE CORES ARE LOWERED. The command is told the workers, and booked the memory, it would have had, so a later run can show that it needs more. The lease may use what it booked, and grows when it is busy (`idle-cores.ts`).
 *
 * IT DOES NOT LEARN ITSELF SMALL: a run that used nearly all it had says nothing of its need, so the next one books twice that. A run its quota stopped below that says nothing at all.
 */
import type { Busiest, Peaks } from "../../host-pressure/resource-use/peaks.types.ts";
import type { Waiter } from "../desk.types.ts";
import type { Ask, Lease, Ledger, Wanted } from "../index.types.ts";
import { holderLabel } from "../resizing/called-back.ts";
import { ROUNDING_SLACK } from "../resizing/idle-cores.ts";
import { wideOf } from "../waiting/resumed-lease.ts";
import { suiteLeast } from "../waiting/suite-asks.ts";
import { historyKey, isElasticAsk } from "./booking.ts";
import type { Learnt, LearntCores, LearntLine, SizedOnHost } from "./learnt-cores.types.ts";

/** The fewest counted runs of a command that say anything of its next one. */
const RUNS_LEAST = 3;

/** The newest counted runs whose highest use is booked. */
const RUNS_JUDGED = 5;

/** A run that used more than this share of what it had was at its limit. */
const AT_LIMIT_SHARE = 0.8;

/** What is booked over the highest use. */
const SPARE_CORES = 1;

/** Whether a busiest stretch says anything of the run's need: not when its quota stopped it (`held`) while it used no more than {@link AT_LIMIT_SHARE} of the cores it could use (`cores` of `of`). PURE. */
const isCounted = ({ cores, of, held }: Busiest): boolean => held !== true || cores > AT_LIMIT_SHARE * of;

/** Whether the `ask` of a waiter may book fewer cores than it is given: it is asked anew (no `resumes`, not `below` a suite), its client says its caller named no cores, and it has a scope, whose quota holds it to them and whose use is learnt. PURE. */
const isLearning = ({ ask, resumes, below }: Waiter): boolean => resumes === undefined && below !== true && ask.learnCores === true && ask.scope !== undefined && ask.jobs === undefined && ask.single !== true && !isElasticAsk(ask);

/** What `waiter` is given of what is `wanted` on the host of `sample`: its cores cut to what `peaks` say its command uses, never under its `--min-jobs` or a suite's least, with the `learnt` record when that is fewer. PURE. */
export function learntWanted(peaks: Peaks, waiter: Waiter, { wanted, sample }: SizedOnHost): Wanted {
  const { ask } = waiter;
  const learnt = isLearning(waiter) ? learntCores(peaks, ask) : null;
  if (learnt === null) return wanted;
  const { cores, ...seen } = learnt;
  const least = Math.max(ask.minJobs ?? 1, ask.suite === true ? suiteLeast(ask, sample) : 1);
  const jobs = Math.max(least, cores);
  return jobs < wanted.jobs ? { ...wanted, jobs, learnt: { had: wanted.jobs, ...seen } } : wanted;
}

/** What the kept runs of the command of `ask` in `peaks` say to book, or null with fewer than {@link RUNS_LEAST} counted ones. PURE. */
export function learntCores(peaks: Peaks, ask: Pick<Ask, "name" | "command">): LearntCores | null {
  const counted = (peaks[historyKey(peaks, ask)] ?? []).flatMap(({ busiest }) => (busiest !== undefined && isCounted(busiest) ? busiest : []));
  const judged = counted.slice(-RUNS_JUDGED);
  const last = judged.at(-1);
  if (last === undefined || judged.length < RUNS_LEAST) return null;
  if (last.cores > AT_LIMIT_SHARE * last.of) return { cores: Math.ceil(2 * last.of), used: last.cores, runs: judged.length, limit: last.of };
  const used = Math.max(...judged.map(({ cores }) => cores));
  return { cores: Math.ceil(used + SPARE_CORES - ROUNDING_SLACK), used, runs: judged.length };
}

/** `lease` as it starts when it booked what its command was seen to use: it may use no more than that until it is busy. A fixed one becomes a wide one of the jobs it would have had, as one that gives cores back does (HEY-541). Any other lease is itself. PURE. */
export function asLearntLease(lease: Lease): Lease {
  const { learnt, elastic, jobs, memoryBytes } = lease;
  if (learnt === undefined) return lease;
  if (elastic !== undefined) return { ...lease, elastic: { ...elastic, most: jobs } };
  const { had } = learnt;
  return { ...lease, elastic: { ...wideOf({ jobs: had, memoryBytes }), most: jobs }, mostJobs: had, coresUsed: { jobs, wasFixed: true } };
}

/** The leases of `ledger` that hold fewer cores than they would have had but for what was learnt. PURE. */
export const learntLines = (ledger: Ledger): LearntLine[] => ledger.flatMap(({ name, unit, service, jobs, learnt, parked }) => (learnt === undefined || parked !== undefined || jobs >= learnt.had ? [] : { name, unit, ...(service !== undefined && { service }), jobs, learnt }));

/** The line `atomaut budget` prints for one of {@link learntLines}: the lease's name and holder (`who`), its `jobs` and its `learnt` record. PURE. */
export const learntLineWords = ({ jobs, learnt, ...who }: LearntLine): string => `${who.name} (${holderLabel(who)}) ${bookedCoresWords(jobs, learnt)}`;

/** What is said of a lease of `jobs` cores booked by its record: the cores it would have `had`, the most `used` of how many `runs`, and the `limit` of a last run that was at it. PURE. */
export function bookedCoresWords(jobs: number, { had, used, runs, limit }: Learnt): string {
  const figure = Math.round(used * 10) / 10;
  const why = limit === undefined ? `used at most ${figure} in its last ${runs} runs` : `its last run used ${figure} of the ${Math.round(limit * 10) / 10} it had`;
  return `books ${jobs} of ${had} free cores: ${why}`;
}
