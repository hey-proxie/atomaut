// @ts-check
/** Which runs' CI the sweep reads now, and when each ticket's was last asked for and read. */
import { openPulls, pullsOf } from "../../board-view/view-types-and-filters.ts";
import type { PoolContext } from "../../pool/pool-context.types.ts";
import type { Entry } from "../../queue/queue-entries-and-outcomes.ts";
import { isLive } from "../../queue/queue-entries-and-outcomes.ts";
import { runsOf } from "../store.ts";
import type { TicketCi } from "../store.types.ts";
import type { TimeNote } from "./read-schedule.types.ts";

/** How long a finished run's CI is left unread once all of its workflow runs are settled: its pushes are done, and only a new push or a re-run changes what it cost. */
export const FINISHED_READ_MS = 15 * 60_000;

/** How long after its closing read a ticket whose pull requests have all merged or closed is still read while one of its workflow runs is not completed: a run that never reports completed is not asked about for good. GitHub's jobs time out at 6 hours. */
export const CLOSING_READS_MS = 24 * 60 * 60_000;

/** When each ticket's CI was last read IN FULL (every repository everyReadAnswered), by pool: kept in memory, since a restart reading everything once is cheap. A read that failed is not one: the next sweep asks again. */
export const lastRead = new WeakMap<PoolContext, Map<string, number>>();

/** When each ticket's CI was last asked for, read or not, by pool: the order the tickets not yet read are tried in, so one that keeps failing does not take the first reads of the others. */
export const lastTried = new WeakMap<PoolContext, Map<string, number>>();

/**
 * The most tickets read for the first time in one sweep. Every read is a synchronous `gh` call and a ticket's first holds one for each of its workflow runs, so a board with many tickets would otherwise hold its event loop for all of them at
 * once the first time it sweeps. The tickets over the limit are read by the next sweeps, and a ticket already read since the board started does not count.
 */
export const FIRST_READS_PER_SWEEP = 3;

/**
 * Whether the board acts on the budget of `entry`, and reads its CI as it goes: a run of its own (not a batch's planning run) with a repository, that is live, or finished with a pull request open.
 * A live run is read as soon as its worker pushes, before a pull request exists, since the pushes that cost the most are a live worker's.
 * @param entry the run on the board
 */
export const isBudgeted = (entry: Entry): boolean =>
  entry.batch === undefined && (entry.repos?.length ?? 0) > 0 && (isLive(entry) || (entry.phase === "finished" && openPulls(entry).length > 0));

/**
 * Whether nothing reads the jobs of a ticket's CI `record` any more at `now` (HEY-274), so that its counted runs can become a total. Its readers are the budget, while the ticket's run on the board (`entry`, or undefined for a ticket that left) is
 * live or has a pull request open; the closing read, and the reads for {@link CLOSING_READS_MS} after it; and the CI ledger, which its caller asks. A run that ended without a pull request is given the same time, since its round may go on. PURE.
 */
export function isCiReadOver(entry: Entry | undefined, record: TicketCi, now: number): boolean {
  if (entry === undefined) return true;
  if (entry.phase !== "finished" || isBudgeted(entry)) return false;
  const isAwaitsClosingRead = record.closedReadAt === undefined && entry.batch === undefined && (entry.repos?.length ?? 0) > 0 && pullsOf(entry).length > 0;
  return !isAwaitsClosingRead && now - Math.max(record.closedReadAt ?? 0, entry.finishedAt ?? 0) >= CLOSING_READS_MS;
}

/**
 * The entries due to be read, with no more than {@link FIRST_READS_PER_SWEEP} of the tickets this board has not read in full since it started: runs that are budgeted before closing reads, then the ones tried longest ago first.
 * @param context the pool whose tickets are read
 * @param due the entries due to be read, in the order the sweep holds them
 */
export function firstReadsLimited(context: PoolContext, due: readonly Entry[]): Entry[] {
  const isUnread = (entry: Entry): boolean => lastRead.get(context)?.has(entry.ticket.key) !== true;
  const tried = (entry: Entry): number => lastTried.get(context)?.get(entry.ticket.key) ?? -Infinity;
  const closingOnly = (entry: Entry): number => (isBudgeted(entry) ? 0 : 1);
  const allowed = new Set(due.filter(isUnread).toSorted((a, b) => closingOnly(a) - closingOnly(b) || tried(a) - tried(b)).slice(0, FIRST_READS_PER_SWEEP));
  return due.filter((entry) => !isUnread(entry) || allowed.has(entry));
}

/**
 * Record `key` at `now` in the pool's `times`.
 * @param time what is recorded
 * @param time.times the times kept per pool, by ticket key
 * @param time.context the pool the time is kept for
 * @param time.key the ticket's key
 * @param time.now the time, in ms since the epoch
 */
export function noteTime({ times, context, key, now }: TimeNote): void {
  const held = times.get(context) ?? new Map<string, number>();
  times.set(context, held);
  held.set(key, now);
}

/**
 * Whether the sweep reads this run's CI now. A live run is read every sweep: its pushes are what cost. A finished run is read when it has not been read since the board started, while any of its workflow runs is not completed, and otherwise once every
 * {@link FINISHED_READ_MS}, so the code host is not asked about every quiet pull request every three minutes. A run whose closing read is still to make is read at once, without the quiet time (a workflow run may have begun since the last read), and again after {@link FINISHED_READ_MS} when that read failed (HEY-201). It reads the queue and the clock and changes nothing.
 * @param context the pool whose queue and clock are read
 * @param entry the run on the board
 */
export function isDueToRead(context: PoolContext, entry: Entry): boolean {
  if (isLive(entry)) return true;
  if (isClosingReadDue(context, entry)) return isClosingReadRetryable(context, entry);
  const runs = runsOf(context.store.get(), entry.ticket.key);
  const read = lastRead.get(context)?.get(entry.ticket.key);
  return runs.some((run) => run.status !== "completed") || read === undefined || context.now() - read >= FINISHED_READ_MS;
}

/**
 * Whether the closing read of `entry`'s ticket on `context`'s queue has not been made yet.
 * @param context the pool whose queue is read
 */
const isClosingReadDue = (context: PoolContext, entry: Entry): boolean => isReadForClosing(context, entry) && context.store.get().ciSpend?.[entry.ticket.key]?.closedReadAt === undefined;

/**
 * Whether the sweep reads the CI of `entry`, a run on `context`'s queue, for its closing read (HEY-201): a run of its own with a repository, finished, whose pull requests have all merged or closed, of a ticket the board holds a record of. It is read once, and then while one of
 * its workflow runs is not completed, for {@link CLOSING_READS_MS} after that read. A ticket with no record was never counted, so it is not asked about now.
 * @param context the pool whose queue is read
 */
export function isReadForClosing(context: PoolContext, entry: Entry): boolean {
  const { batch, repos, phase } = entry;
  const record = context.store.get().ciSpend?.[entry.ticket.key];
  const isSettled = batch === undefined && (repos?.length ?? 0) > 0 && phase === "finished" && pullsOf(entry).length > 0 && openPulls(entry).length === 0;
  if (!isSettled || record === undefined) return false;
  if (record.closedReadAt === undefined) return true;
  return context.now() - record.closedReadAt < CLOSING_READS_MS && Object.values(record.runs).some((run) => run.status !== "completed");
}

/**
 * Whether the last read of `entry`'s ticket on `context`'s queue did not fail, or failed {@link FINISHED_READ_MS} ago: a closing read that keeps failing is not asked again every sweep.
 * @param context the pool whose queue and clock are read
 */
const isClosingReadRetryable = (context: PoolContext, entry: Entry): boolean => {
  const key = entry.ticket.key;
  const tried = lastTried.get(context)?.get(key);
  const read = lastRead.get(context)?.get(key);
  const isFailed = tried !== undefined && (read === undefined || read < tried);
  return !isFailed || context.now() - tried >= FINISHED_READ_MS;
};
