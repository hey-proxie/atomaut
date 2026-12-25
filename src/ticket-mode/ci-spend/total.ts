/**
 * module: a ticket's CI once nothing reads its jobs any more (HEY-274) -- one total in place of its runs, with what keeps a run from being counted twice -- PURE
 *
 * THE JOBS ARE THE BULK of a CI record, and are kept while the budget, the closing read or the CI ledger reads them (`isCiReadOver`, `isDoneWith`). After that the page needs three figures, and a later read of the branch, which answers with the
 * jobs of every attempt, needs to know what is new: of a run in the total, the jobs that started after its last counted one, and a push only for a commit the total does not have.
 */
import type { BranchCiRun } from "../../plugins/contracts/code-host.ts";
import type { TicketCi } from "./store.types.ts";
import { runsSince, startedAfter, totalsOf } from "./weigh.ts";
import type { CiFigures, CountedRun, CiTotal, RunIsDone } from "./total.types.ts";

/**
 * `record` with the runs that `isDone` says nothing reads moved into its total, or `record` itself when there are none. PURE.
 *
 * @param record the ticket's CI
 * @param since when the ticket's latest run began to count (`ciSinceOf`), or now when it has not
 * @param isDone whether nothing reads a run's jobs any more
 */
export function withTotal(record: TicketCi, since: number, isDone: RunIsDone): TicketCi {
  const runs = Object.values(record.runs);
  const done = runs.filter(isDone);
  if (done.length === 0) return record;
  return { ...record, runs: byId(runs.filter((run) => !done.includes(run))), total: totalOf({ ...record, runs: byId(done.map(withCompletedJobs)) }, since) };
}

/** The total of all that `counted` holds, its earlier total and its runs, for a run that counts from `since`. PURE. */
function totalOf(counted: TicketCi, since: number): CiTotal {
  const { total: before } = counted;
  const runs = Object.values(counted.runs);
  return {
    runs: { ...before?.runs, ...Object.fromEntries(runs.map((run) => [run.id, countedRun(run, before?.runs[run.id])])) },
    heads: [...new Set([...(before?.heads ?? []), ...runs.map(({ headSha }) => headSha)])],
    since, newer: { since: holdBaseOf(counted), weighted: newerWeightedOf(counted, runs) }, ticket: ticketFiguresOf(counted), run: runFiguresOf(counted, since),
  };
}

const byId = (runs: readonly BranchCiRun[]): Record<string, BranchCiRun> => Object.fromEntries(runs.map((run) => [run.id, run]));

/** What a count knows of a run it has not counted before. */
const NOTHING_COUNTED: CountedRun = { attempt: 0, through: 0 };

/**
 * `run` as a count knows it, `before` being what it knew of it. A job whose start cannot be read moves nothing on. PURE.
 */
export const countedRun = (run: BranchCiRun, before: CountedRun = NOTHING_COUNTED): CountedRun => {
  const { attempt = 1, jobs } = run;
  return { attempt, through: Math.max(before.through, ...jobs.map(({ startedAt }) => Date.parse(String(startedAt))).filter(Number.isFinite)) };
};

/** `run` with only its completed jobs, which are all that is counted of it: a completed run's read can hold a job of its next attempt that is still running, and that job must stay new until it has its minutes. PURE. */
export const withCompletedJobs = (run: BranchCiRun): BranchCiRun => ({ ...run, jobs: run.jobs.filter(({ completedAt }) => completedAt !== null) });

/** The time after which a job of the ticket of `record` is new to its next hold: its last hold, or else its first full read. PURE. */
export const holdBaseOf = (record: Pick<TicketCi, "historyReadAt" | "heldAt">): number => Math.max(record.historyReadAt ?? 0, record.heldAt ?? 0);

/** The weighted minutes that are new to the next hold of `record`: those of `runs`, the ones held beside its total, and the total's own, when it was made since the last hold. PURE. */
export function newerWeightedOf(record: Pick<TicketCi, "historyReadAt" | "heldAt" | "total">, runs: readonly BranchCiRun[]): number {
  const since = holdBaseOf(record);
  const newer = record.total?.newer;
  return (newer?.since === since ? newer.weighted : 0) + totalsOf(startedAfter(runs, since)).weighted;
}

/** What the ticket of `record` has cost: its total and the runs held beside it. PURE. */
export const ticketFiguresOf = (record: TicketCi | undefined): CiFigures => figuresOf(Object.values(record?.runs ?? {}), record?.total?.ticket, record?.total?.heads);

/** What the run that counts from `since` has cost, on the ticket of `record`. A total made for an earlier run has none of it. PURE. */
export function runFiguresOf(record: TicketCi, since: number): CiFigures {
  const { runs, total } = record;
  const own = runsSince(Object.values(runs), since);
  return total?.since === since ? figuresOf(own, total.run, total.heads) : figuresOf(own);
}

/** The figures of no run at all, the start of a count. */
const NO_FIGURES: CiFigures = { pushes: 0, jobs: 0, weighted: 0 };

/** The figures of `runs` on top of those `counted` already, whose commits, `heads`, are no new push. PURE. */
function figuresOf(runs: readonly BranchCiRun[], counted: CiFigures = NO_FIGURES, heads: readonly string[] = []): CiFigures {
  const { jobs, weighted } = totalsOf(runs);
  const { pushes } = totalsOf(runs.filter(({ headSha }) => !heads.includes(headSha)));
  return { pushes: counted.pushes + pushes, jobs: counted.jobs + jobs, weighted: counted.weighted + weighted };
}

/** What the runs `read` hold that is not in `total`: a run it has not had, and of one it has, the jobs that started after its last counted one. A newer attempt is kept with no such job yet, so that it is read again. PURE. */
export function notInTotal(read: readonly BranchCiRun[], total: CiTotal): BranchCiRun[] {
  return read.flatMap((run) => {
    const counted = total.runs[run.id];
    if (counted === undefined) return [run];
    const [again] = startedAfter([run], counted.through);
    return again.jobs.length > 0 || (run.attempt ?? 1) > counted.attempt ? [again] : [];
  });
}
