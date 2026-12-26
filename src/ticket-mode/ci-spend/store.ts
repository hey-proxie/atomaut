import type { BranchCiRun } from "../../plugins/contracts/code-host.ts";
import type { Queue } from "../queue/queue-entries-and-outcomes.ts";
import { withoutKeys } from "../../lib/values/without-keys.ts";
import { notInTotal } from "./total.ts";
import type { CiTotal } from "./total.types.ts";
import type { AdvisoryFlag, BudgetStepRecord, RecordedRead, TicketCi } from "./store.types.ts";

/** The most tickets kept that are no longer on the queue (dismissed or removed): the ones read most recently. */
export const GONE_TICKETS_MAX = 50;

/** The board's passes a hold lasts: it is set between two passes, so the first it sees is a part of one at most, and the second is a whole one in which the run does not start. */
export const HOLD_PASSES = 2;

/**
 * The runs of ticket `key`, as the board last read them and still holds their jobs; none for a ticket it has not read. PURE.
 * @param queue the queue whose CI record is read
 * @param key the ticket's key
 */
export const runsOf = (queue: Queue, key: string): readonly BranchCiRun[] => Object.values(queue.ciSpend?.[key]?.runs ?? {});

/** The runs of ticket `key` in `queue` that are settled, completed with their jobs held or in its total, by id, each with the attempt held (1 for a record that holds none). A run is not asked for again unless the host lists a newer attempt of it. PURE. */
export const settledAttempts = (queue: Queue, key: string): ReadonlyMap<number, number> =>
  new Map([...Object.entries(queue.ciSpend?.[key]?.total?.runs ?? {}).map(([id, { attempt }]) => [Number(id), attempt] as const),
    ...runsOf(queue, key).filter((run) => run.status === "completed").map((run) => [run.id, run.attempt ?? 1] as const)]);

/**
 * Record `read` in `queue` as the runs of ticket `key`, merged with what is held, at `now`. `fullSince` is when the read began, given for a read every repository answered: the first of them is kept as `historyReadAt`. Written even when nothing
 * changed but the time: callers compare before they update. PURE.
 */
export function recordRuns(queue: Queue, key: string, { read, now, fullSince }: RecordedRead): Queue {
  const held = queue.ciSpend?.[key];
  const historyReadAt = held?.historyReadAt ?? fullSince;
  const next: TicketCi = { ...held, runs: mergedRuns(held?.runs ?? {}, read, held?.total), readAt: now, ...(historyReadAt === undefined ? {} : { historyReadAt }) };
  return { ...queue, ciSpend: withoutOldGone(queue, { ...queue.ciSpend, [key]: next }) };
}

/**
 * `read` merged into the runs the board has `held` of the ticket: a run read with its jobs replaces what was held; a run read as settled (no jobs, and still completed) keeps the jobs held; a settled run that is no longer completed
 * (a re-run began) keeps its old jobs but is asked for again next time, since the new attempt's jobs are not read. A run listed with a newer attempt than the one held is read with its jobs by the host, and replaces what was held. A run the read no longer lists stays. Of a run
 * that is in the ticket's `total`, only what began after it is merged. PURE.
 */
export function mergedRuns(held: Readonly<Record<string, BranchCiRun>>, read: readonly BranchCiRun[], total?: CiTotal): Record<string, BranchCiRun> {
  const merged = { ...held };
  const runs = total === undefined ? read : notInTotal(read, total);
  for (const run of runs) merged[run.id] = mergedRun(held, run);
  return merged;
}

function mergedRun(held: Readonly<Record<string, BranchCiRun>>, run: BranchCiRun): BranchCiRun {
  const before = held[run.id];
  const isUnread = before !== undefined && before.status === "completed" && run.jobs.length === 0 && (run.attempt ?? 1) <= (before.attempt ?? 1);
  return isUnread ? { ...before, status: run.status } : run;
}

/** Record in `queue`, on ticket `key`, the `step` taken: a warning, a hold (with the warning, if the ticket had none) or a multiple taken as held without one. The first warning stays. PURE. */
export function recordBudgetStep(queue: Queue, key: string, step: BudgetStepRecord): Queue {
  const held = queue.ciSpend?.[key];
  if (held === undefined) return queue;
  const warned = held.warned ?? step.warned;
  return { ...queue, ciSpend: { ...queue.ciSpend, [key]: { ...held, ...step, ...(warned === undefined ? {} : { warned }) } } };
}

/** Record in `queue` that the closing read of ticket `key` began at `at`: the first one stands, and a ticket the board holds no record of is left as it is. PURE. */
export function recordClosedRead(queue: Queue, key: string, at: number): Queue {
  const held = queue.ciSpend?.[key];
  if (held === undefined || held.closedReadAt !== undefined) return queue;
  return { ...queue, ciSpend: { ...queue.ciSpend, [key]: { ...held, closedReadAt: at } } };
}

/** Record in `queue` whether ticket `key` is `advisory`, leaving it as it was when it already says so. PURE. */
export function recordAdvisory(queue: Queue, key: string, { advisory }: AdvisoryFlag): Queue {
  const held = queue.ciSpend?.[key];
  if (held === undefined) return queue;
  const wasAdvisory = held.advisory === true;
  if (wasAdvisory === advisory) return queue;
  return { ...queue, ciSpend: { ...queue.ciSpend, [key]: advisory ? { ...held, advisory } : withoutKeys(held, "advisory") } };
}

/** The `records` with those of tickets no longer on `queue` cut to {@link GONE_TICKETS_MAX}: the ones that hold runs first, so that a ticket which ran nothing takes no total's place, and then the ones read most recently. PURE. */
function withoutOldGone(queue: Queue, records: Readonly<Record<string, TicketCi>>): Readonly<Record<string, TicketCi>> {
  const onQueue = new Set(queue.entries.map((entry) => entry.ticket.key));
  const gone = Object.keys(records).filter((key) => !onQueue.has(key));
  if (gone.length <= GONE_TICKETS_MAX) return records;
  const dropped = new Set(gone.map((key, order) => ({ key, order })).toSorted((a, b) => worthKeeping(records[a.key]!, records[b.key]!) || b.order - a.order).slice(GONE_TICKETS_MAX).map(({ key }) => key));
  return Object.fromEntries(Object.entries(records).filter(([key]) => !dropped.has(key)));
}

/** Order `a` and `b` with the record to keep first: one that holds a run before one that holds none, then the one read last. */
const worthKeeping = (a: TicketCi, b: TicketCi): number => ranOf(b) - ranOf(a) || b.readAt - a.readAt;

/** 1 for a `record` that holds a run, or the total of some, 0 for one that holds none. */
const ranOf = (record: TicketCi): number => (hasRun(record) ? 1 : 0);

/** Whether `record` holds a run, or the total of some. PURE. */
export const hasRun = (record: TicketCi): boolean => record.total !== undefined || Object.keys(record.runs).length > 0;
