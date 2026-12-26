// @ts-check

import type { Entry, Outcome, PublishRun, RunChoice, WriterRun } from "../queue/queue-entries-and-outcomes.ts";
import { batchDirectory, batchFolder, publishDirectory, publishFolder } from "./pool-paths.ts";
import type { RunPlace } from "./pool-paths.types.ts";
import { herdrName } from "./pool-herdr.ts";
import { ticketDirectory, ticketFolder, writerDirectory, writerFolder } from "../ticket-source/ticket-paths.ts";
import { writerOf } from "../queue-store/queue.ts";
import type { PoolContext } from "./pool-context.types.ts";
import { causeCodeOf } from "../outside-calls/crash-retry.ts";
import { settleQueue } from "../queue-store/settle.ts";
import type { KeyedQueueChange, Miss, PaneRecord, QueueChange } from "./pool-state.types.ts";
import { stopLine } from "./board-stop.ts";
import { journalEntry } from "./journal-entry.ts";

/** Listings in a row a run may be missing from before its workspace counts as gone: a running run is then crashed, and a parked one unparked. */
const MISSES_TO_GONE = 2;

/**
 * A line in the board's log, which is its standard error. The journal takes each line break as a new entry and judges it by its own words, so a message is written as one line ({@link journalEntry}).
 * While the board stops, the line states that it is info ({@link stopLine}).
 * @param line the message to write, which may run over several lines
 */
export const log = (line: string): void => { process.stderr.write(`ticket:serve: ${stopLine(journalEntry(line))}\n`); };

/**
 * What `error` says, and, when it carries one, the code of the network error under it, so a `fetch failed` in the board's log says why (A11-345): `fetch failed (UND_ERR_SOCKET)`.
 * @param error the error the message is read from
 */
export const messageOf = (error: unknown): string => {
  const message = String((error as Error)?.message ?? error);
  const code = causeCodeOf(error);
  return code === undefined || message.includes(code) ? message : `${message} (${code})`;
};

/**
 * How a run that could not start ended: crashed, with the first line of its error.
 * @param error the error the run could not start with
 */
export const crashed = (error: unknown): Outcome => ({ kind: "crashed", reason: messageOf(error).split("\n", 1)[0] });

/**
 * A run is a planning run while its entry still needs its plan and this machine has a planner.
 * @param context the pool's context, whose settings say whether this machine has a planner
 * @param entry the queue entry
 */
export const isPlanning = (context: PoolContext, entry: Entry): boolean => {
  const { settings } = context;
  return entry.plan !== undefined && settings.planner !== null;
};

/**
 * The model and effort a run starts on: the planning ones for a planning run, the ones its plan was written with for the planner's round of a stand-off (A11-290, when the plan recorded them), and the entry's own otherwise.
 * @param context the pool's context
 * @param entry the queue entry
 */
export const runChoice = (context: PoolContext, entry: Entry): RunChoice => {
  if (isPlanning(context, entry) && entry.plan) return entry.plan;
  return entry.standoff?.stage === "planner" && entry.plannedWith ? entry.plannedWith : entry;
};

/**
 * Apply `change` to the queue of `context`, and hand the store the result only when it says something new (HEY-274): most transitions build the entry again whatever they read, and the pool's looks read the same thing pass after pass.
 * A change whose save failed is saved first then, so a pass never goes on as if it were on disk.
 * @param context the pool's context
 * @param change the change to the queue
 */
export const update = (context: PoolContext, change: QueueChange): void => {
  const { store } = context;
  const before = store.get();
  const after = settleQueue(before, change(before));
  if (after === before) store.retry?.();
  else store.set(after);
};

/**
 * Forget a run's bookkeeping: its missed listings, the start dialogs answered on it, whether the pool started it (A11-78), the plan attach it was trying again (A11-216), the result write it was trying again (A11-304), and the environment its pane lost (A11-279). Called where its workspace is closed and its record ends.
 * @param context the pool's context
 * @param name the run's name
 */
export const forgetRun = (context: PoolContext, name: string): void => {
  const { answered, attachRetries, envLost, looks, misses, reseating, startedHere, writeRetries } = context;
  misses.delete(name);
  looks.declined.delete(name);
  answered.delete(name);
  startedHere.delete(name);
  attachRetries.delete(name);
  writeRetries.delete(name);
  envLost.delete(name);
  reseating.delete(name);
};

/**
 * Apply `change` to each of `entries` in turn.
 * @param context the pool's context
 * @param entries the entries to change
 * @param change the change to make for one entry, by its ticket's key
 */
export const updateEach = (context: PoolContext, entries: readonly Entry[], change: KeyedQueueChange) =>
  update(context, (queue) => {
    let next = queue;
    for (const entry of entries) next = change(next, entry.ticket.key);
    return next;
  });

/**
 * The pane a run's record holds, as a {@link RunPlace} carries it: none until the run has one. PURE.
 * @param given the run's record
 */
const paneOf = (given: PaneRecord): Pick<RunPlace, "pane"> => (given.pane === undefined ? {} : { pane: given.pane });

/**
 * Where the run an entry is in lives: the herdr name of its workspace, the folder holding its brief and outcome, the folder its
 * agent starts in, and its pane. A ticket of a batch is in its batch's run, which is the only way a live or parked entry keeps its batch.
 * @param context the pool's context
 * @param entry the queue entry
 */
export const runPlace = (context: PoolContext, entry: Entry): RunPlace => {
  const { settings } = context;
  return entry.batch === undefined
    ? { name: herdrName(entry.ticket.key), dir: ticketDirectory(settings, entry.ticket.key), folder: ticketFolder(settings, entry.ticket.key), ...paneOf(entry) }
    : { name: herdrName(entry.batch), dir: batchDirectory(settings, entry.batch), folder: batchFolder(settings, entry.batch), ...paneOf(entry) };
};

/**
 * The entries in `entry`'s run, as the queue has them now: every ticket of its batch in the same phase and workspace, or else the entry alone.
 * @param context the pool's context
 * @param entry the queue entry
 */
export const runMembers = (context: PoolContext, entry: Entry): Entry[] => {
  const { store } = context;
  return entry.batch === undefined ? [entry]
    : store.get().entries.filter((other) => other.batch === entry.batch && other.phase === entry.phase && other.workspace === entry.workspace);
};

/** How long after a quick look acted on a run what it saw is not taken as a second sighting (HEY-281): an event brings the look in the middle of a change. */
export const AFTER_LOOK_MS = 10_000;

/** Whether a quick look at `lookedAt` was less than {@link AFTER_LOOK_MS} before `now`. PURE. */
export const wasJustLooked = (lookedAt: number | undefined, now: number): boolean => lookedAt !== undefined && now - lookedAt < AFTER_LOOK_MS;

/**
 * A quick look (HEY-281) found the run named `name` missing from its listing. It counts the first miss alone, in the pool `context`, notes when it last saw the run missing, so no pass confirms that miss for {@link AFTER_LOOK_MS}, and
 * answers false: a look ends no run.
 * @param context the pool's context
 * @param name the run's name
 */
export function missedByLook(context: PoolContext, name: string): boolean {
  context.misses.set(name, { count: context.misses.get(name)?.count ?? 1, lookedAt: context.now() });
  return false;
}

/**
 * Count one more listing in a row that the run named `name` of the pool `context` was missing from. True once that reaches {@link MISSES_TO_GONE}, so a pass ends the run, unless a quick look found it missing a moment before:
 * then a later pass does.
 * @param context the pool's context
 * @param name the run's name
 */
export function missedAgain(context: PoolContext, name: string): boolean {
  const { misses } = context;
  const held: Miss | undefined = misses.get(name);
  const count = (held?.count ?? 0) + 1;
  misses.set(name, { ...held, count });
  return count >= MISSES_TO_GONE && !wasJustLooked(held?.lookedAt, context.now());
}

/**
 * Whether the run `entry` was taken from is still the run on the queue: not stopped, retried or started again since.
 * @param context the pool's context
 * @param entry the run's entry when it was taken
 */
export const isSameRun = (context: PoolContext, entry: Entry): boolean => {
  const { store } = context;
  const now = store.get().entries.find((other) => other.ticket.key === entry.ticket.key);
  return now?.phase === "running" && now.workspace === entry.workspace && now.startedAt === entry.startedAt;
};

export const phaseOf = (context: PoolContext, key: string) => {
  const { store } = context;
  return store.get().entries.find((other) => other.ticket.key === key)?.phase;
};

/**
 * Where a new-ticket run lives. Its herdr name is its id's, which no ticket's key can be.
 * @param context the pool's context
 * @param run the new-ticket run
 */
export const writerPlace = (context: PoolContext, run: WriterRun): RunPlace => {
  const { settings } = context;
  return { name: herdrName(`writer-${run.id}`), dir: writerDirectory(settings, run.id), folder: writerFolder(settings, run.id), ...paneOf(run) };
};

/**
 * Whether the new-ticket run `id`'s agent is still running: a stop or a failure while its outcome is read is the last word, so nothing overwrites it.
 * @param context the pool's context
 * @param id the new-ticket run's id
 */
export const isWriterAgentRunning = (context: PoolContext, id: string): boolean => {
  const { store } = context;
  return writerOf(store.get(), id)?.phase === "running";
};

/**
 * Where a publish run lives. Its herdr name is its id's, which no ticket's key can be.
 * @param context the pool's context
 * @param publish the publish run
 */
export const publishPlace = (context: PoolContext, publish: PublishRun): RunPlace => {
  const { settings } = context;
  return { name: herdrName(`publish-${publish.id}`), dir: publishDirectory(settings, publish.id), folder: publishFolder(settings), ...paneOf(publish) };
};
