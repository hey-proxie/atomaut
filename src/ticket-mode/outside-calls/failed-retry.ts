// @ts-check
/**
 * The one automatic retry a new-ticket run or a publish run gets when it ends Failed, whatever the cause (A11-494, F6 of `docs/human-waits.md`). PURE.
 *
 * A FAILED RUN WAITED FOR A PERSON'S RETRY, ALTHOUGH NOTHING ON THE ESCALATION LIST WAS INVOLVED. These runs are not queue entries, so the mark that they were retried is kept on their own records: a writer run's
 * copy carries `retryOf`, and a publish run carries `retried`. A retry never repeats an outward act or work already done: a writer run that made a ticket, or whose record of what it made could not be read, is not
 * retried (a second run would file them twice), and neither is a publish run that was seen working or wrote its links file (it may have posted). A grill run is a person's, and the board's check runs have their own
 * rules (`after-merge/verify/check-runs.ts`), so only a `quick` writer run is retried.
 */
import { type PublishRun, type Queue, type WriterRun } from "../queue/queue-entries-and-outcomes.ts";
import { queueWriter, STOPPED_ON_THE_BOARD, writerOf } from "../queue-store/queue.ts";
import type { AskAgain, FailedRun, QueueWithRefusal, RequestRef } from "./failed-retry.types.ts";

/** The id of the run that retries the writer run `id`. PURE. */
export const retryIdOf = (id: string): string => `${id}-retry`;

/**
 * Whether the finished writer run `run` may be retried once by the board: a `quick` run that failed for any reason but a person's stop, made no ticket, and is not itself a retry. A run with a `team` is the dependency
 * sweep's, which follows its run by id and asks again itself, so it is not retried either. The caller also checks that the record of the tickets it made was read: a run whose record cannot be read may have filed some. PURE.
 */
export function isWriterRetryable(run: WriterRun): boolean {
  const isFailed = run.failure !== undefined && !run.failure.startsWith(STOPPED_ON_THE_BOARD);
  return run.phase === "finished" && run.mode === "quick" && isFailed && run.tickets.length === 0 && run.retryOf === undefined && run.team === undefined;
}

/**
 * The request that asks the failed run `id` of `queue` again for `agent`, under the new id `as`, and the queue with `id` marked as asked again (HEY-285). The request keeps its text, placement, form, model and queueing. It is
 * the request's own retry, not counted against the daily cap, so only a request that failed through the board's fault gets one: it failed for good, filed no ticket, and was not itself asked this way. THROWS a sentence
 * naming which of those is not so.
 * @param queue the queue the request is on
 * @param id the failed request's id
 * @param ask what asks for it again
 * @param ask.agent who asks
 * @param ask.as the new request's id
 * @param ask.now the time (ms)
 */
export function askedAgain(queue: Queue, id: string, { agent, as, now }: AskAgain): Queue {
  const run = writerOf(queue, id);
  if (run === undefined) throw new Error(`no new-ticket request ${id}`);
  if (!isFailedForGood(run, queue.writers ?? [])) throw new Error(`request ${id} is not one that failed for good: only such a request is asked again without counting against the daily cap`);
  if (run.tickets.length > 0) throw new Error(`request ${id} filed ${run.tickets.map(({ key }) => key).join(", ")}, so asking it whole would file them twice: write_tickets for only what is missing`);
  if (run.capFree === true) throw new Error(`request ${id} was already asked again once outside the daily cap: write_tickets with its text, which counts against the cap`);
  const again = { ...retryRequestOf(run, run.failure), id: as, agent, capFree: true as const };
  return markedRetried(queueWriter(queue, again, now), id);
}

/**
 * Whether `run`, one of `runs`, is a request that failed for good: a finished `quick` run with a failure that no person stopped, with no `team` (the dependency sweep asks again itself), and that the board did not queue again. The first
 * failure of a pair is left to its retry, so one request is one failure. `retried` outlives the retry, so a retry that filed the tickets and was then dismissed does not bring the first failure back. PURE.
 * @param run the request
 * @param runs every new-ticket request of the board
 */
export function isFailedForGood<Run extends Omit<WriterRun, "startedFrom">>(run: Run, runs: readonly RequestRef[]): run is Run & FailedRun {
  return run.phase === "finished" && run.mode === "quick" && run.failure !== undefined && !run.failure.startsWith(STOPPED_ON_THE_BOARD) && run.team === undefined
    && run.retried !== true && runs.every(({ id }) => id !== retryIdOf(run.id));
}

/**
 * The failed writer run `id` of `queue` queued again at `now` as a new run with the same request, `<id>-retry`, which records what it retries. The failed run keeps its record, marked `retried`, so its cause stays on the board. The cap on
 * unfinished requests still holds: when it refuses, the queue is returned unchanged with its words as `refused`. PURE.
 */
export function retryWriter(queue: Queue, id: string, now: number): QueueWithRefusal {
  const run = writerOf(queue, id);
  if (run === undefined || run.failure === undefined || writerOf(queue, retryIdOf(id)) !== undefined) return { queue };
  const queued = queuedOrRefused(queue, retryRequestOf(run, run.failure), now);
  return queued.refused === undefined ? { queue: markedRetried(queued.queue, id) } : queued;
}

/** `queue` with its writer run `id` marked as queued again (HEY-285): the mark stays once the retry is dismissed. PURE. */
const markedRetried = (queue: Queue, id: string): Queue => ({ ...queue, writers: (queue.writers ?? []).map((run) => (run.id === id ? { ...run, retried: true } : run)) });

/** `queue` with `request` queued at `now`, or `queue` as it is with the words of the cap that refused it. PURE. */
function queuedOrRefused(queue: Queue, request: Parameters<typeof queueWriter>[1], now: number): QueueWithRefusal {
  try {
    return { queue: queueWriter(queue, request, now) };
  } catch (error) {
    return { queue, refused: (error as Error).message };
  }
}

/** The request that retries the writer run `run`, which failed with `failure`: the same request, model and placement, under the id `<id>-retry`, naming what it retries. PURE. */
function retryRequestOf(run: WriterRun, failure: string): Parameters<typeof queueWriter>[1] {
  const { id, request, mode, placement, form, model, effort, team, ticket, startedFrom, boardRecords, queueAfter, agent } = run;
  const copied = { ...(team !== undefined && { team }), ...(ticket !== undefined && { ticket }), ...(startedFrom !== undefined && { startedFrom }), ...(boardRecords !== undefined && { boardRecords }), ...(queueAfter !== undefined && { queueAfter }), ...(agent !== undefined && { agent }) };
  return { id: retryIdOf(id), request, mode, placement, form, model, effort, ...copied, retryOf: { id, failure } };
}

/**
 * Whether the finished publish run `publish` may be started again once by the board: it failed, has not been retried, and was never seen working. The caller also checks it wrote no links file: a run with one may have
 * posted. PURE.
 */
export const isPublishRetryable = (publish: PublishRun): boolean =>
  publish.phase === "finished" && publish.failure !== undefined && publish.retried === undefined && publish.seenWorking !== true;

/**
 * The failed publish run of `queue` queued again at `now`: the same run, with the same pull requests and checks, recording why it failed. What its last start and end recorded is not carried. A queue whose publish run
 * has not failed is returned as it is. PURE.
 */
export function retryPublish(queue: Queue, now: number): Queue {
  const { publish } = queue;
  if (publish?.failure === undefined) return queue;
  const { id, keys, prs, checks, failure } = publish;
  return { ...queue, publish: { id, keys, prs, ...(checks !== undefined && { checks }), phase: "queued", queuedAt: now, retried: { failure, at: now } } };
}
