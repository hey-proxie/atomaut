/**
 * module: a ticket's CI once nothing reads its jobs any more (HEY-274) -- one total in place of its runs, with what keeps a run from being counted twice -- PURE
 *
 * THE JOBS ARE THE BULK of a CI record, and are kept while the budget, the closing read or the CI ledger reads them (`isCiReadOver`, `isDoneWith`). After that the page needs three figures, and a later read of the branch needs to know each
 * run it has had, by id and attempt. A re-run answers with the jobs of every attempt, so of a run in the total only the jobs that started after it count, and its commit is no new push.
 */
import type { BranchCiRun } from "../../plugins/contracts/code-host.ts";
import type { TicketCi } from "./store.ts";
import { runsSince, totalsOf } from "./weigh.ts";

/** What the page shows of some CI: its pushes (distinct heads), jobs and weighted minutes. */
export type CiFigures = Readonly<{ pushes: number; jobs: number; weighted: number }>;

/** The counted runs of a ticket: their attempts by run id, the time `through` which their jobs had started, and the figures of all of them (`ticket`) and of those that were the latest run's own (`run`). */
export type CiTotal = Readonly<{ attempts: Readonly<Record<string, number>>; through: number; ticket: CiFigures; run: CiFigures }>;

const NOTHING: CiFigures = { pushes: 0, jobs: 0, weighted: 0 };

const sum = (a: CiFigures, b: CiFigures): CiFigures => ({ pushes: a.pushes + b.pushes, jobs: a.jobs + b.jobs, weighted: a.weighted + b.weighted });

/**
 * `record` with the runs that `isDone` says nothing reads moved into its total, or `record` itself when there are none. A run whose commit another, unfinished run is on stays, so that the commit is not counted as two pushes. PURE.
 *
 * @param record the ticket's CI
 * @param since when the ticket's latest run began to count (`ciSinceOf`)
 * @param isDone whether nothing reads a run's jobs any more
 */
export function withTotal(record: TicketCi, since: number, isDone: (run: BranchCiRun) => boolean): TicketCi {
  const runs = Object.values(record.runs);
  const headsInUse = new Set(runs.filter((run) => !isDone(run)).map(({ headSha }) => headSha));
  const [done, left] = [runs.filter(({ headSha }) => !headsInUse.has(headSha)), runs.filter(({ headSha }) => headsInUse.has(headSha))];
  if (done.length === 0) return record;
  const counted = { ...record, runs: Object.fromEntries(done.map((run) => [run.id, run])) };
  const attempts = { ...record.total?.attempts, ...Object.fromEntries(done.map((run) => [run.id, run.attempt ?? 1])) };
  const total: CiTotal = { attempts, through: record.readAt, ticket: ticketFiguresOf(counted), run: runFiguresOf(counted, since) };
  return { ...record, runs: Object.fromEntries(left.map((run) => [run.id, run])), total };
}

/** What the ticket of `record` has cost: its total and the runs held beside it. PURE. */
export const ticketFiguresOf = (record: TicketCi | undefined): CiFigures =>
  sum(record?.total?.ticket ?? NOTHING, figuresOf(Object.values(record?.runs ?? {}), record?.total));


/** What the run that counts from `since` has cost, on the ticket of `record`. A total made before the run began has none of it. PURE. */
export function runFiguresOf(record: TicketCi, since: number): CiFigures {
  const { runs, total } = record;
  const before = total === undefined || since > total.through ? NOTHING : total.run;
  return sum(before, figuresOf(runsSince(Object.values(runs), since), total));
}


/** The figures of `runs`, where a run that is in the `total` already adds its jobs and no push. PURE. */
function figuresOf(runs: readonly BranchCiRun[], total: CiTotal | undefined): CiFigures {
  const { jobs, weighted } = totalsOf(runs);
  const firstSeen = runs.filter(({ id }) => total?.attempts[id] === undefined);
  return { pushes: totalsOf(firstSeen).pushes, jobs, weighted };
}


/** What the runs `read` hold that is not in `total`: a run it has not had, and the newer attempts of one it has, with only the jobs that started after it. PURE. */
export function notInTotal(read: readonly BranchCiRun[], total: CiTotal): BranchCiRun[] {
  const { attempts, through } = total;
  return read.flatMap((run) => {
    const counted = attempts[run.id];
    if (counted === undefined) return [run];
    if ((run.attempt ?? 1) <= counted) return [];
    return [{ ...run, jobs: run.jobs.filter(({ startedAt }) => startedAt === null || Date.parse(startedAt) > through) }];
  });
}
