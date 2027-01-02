// @ts-check
/**
 * The person chooses every entry: nothing is added by a filter or label, an entry exists only because someone selected the ticket on the board (or named it to `ticket:serve`'s API).
 * Which repositories a ticket is worked in is the worker's call, recorded here as the worker makes its worktrees.
 * Every transition is a pure function of the queue that returns a new one, so the board, the pool and the tests share one set of rules.
 * The server is the queue's only writer.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

import { isCheckRun } from "../after-merge/verify/check-runs.ts";
import { hasLoginHold } from "../claude-account/claude-login.ts";
import { keptWriters } from "../queue/mended-request.ts";
import { notQueued } from "../queue/queue-after-writing.ts";
import type { Queue, WriterRun, WriterTicket } from "../queue/queue-entries-and-outcomes.ts";
import { MAX_WRITER_RUNS, replace } from "../queue/queue-entries-and-outcomes.ts";
import type { ToolPin } from "../queue/queue-pins.types.ts";
import { slotsHeld } from "../queue/queue-transitions.ts";
import type { SavedQueue, WriterChange, WriterEndedGiven, WriterFailedGiven, WriterPlace, WriterStoppedGiven, WriterWaitingGiven } from "./queue.types.ts";
import { isAllowanceHolding } from "./queue/allowance-hold.ts";
import { writerAsRead } from "./queue/saved-writer.ts";
import { entryAsRead, runLogAsRead, writtenForm } from "./written-form.ts";

/**
 * Record that the board completed the ticket of the finished run `key`, so it is not completed again.
 * @param queue the board's queue of runs
 * @param key the key of the finished run whose ticket the board completed
 */
export const recordClosedByBoard = (queue: Queue, key: string): Queue => replace(queue, key, (entry) => ({ ...entry, closedByBoard: true }));

/** A queue as a board saved it: an older one's writer runs may hold fields this board no longer writes. */
/** The queue in the one file at `path`, or an empty one with `max` when there is no file yet. A board's own state is in its database: `queue-store/read.ts` reads either. */
export function loadQueue(path: string, max: number): Queue {
  return existsSync(path) ? queueAsRead(JSON.parse(readFileSync(path, "utf8")) as SavedQueue, max) : emptyQueue(max);
}

/** `records`, or undefined when it holds none: by-ticket records that are empty say what absent ones do. PURE. */
const unlessEmpty = <T extends object>(records: T | undefined): T | undefined => (Object.keys(records ?? {}).length === 0 ? undefined : records);

/** The queue `saved` holds, as this board reads it: with `max` workers when it names none, and paused when it does not say. PURE. */
export function queueAsRead(saved: SavedQueue, max: number): Queue {
  const { runLog, ciSpend, ciBudget, interventions, allowance, claudeLogin, repoHolds, repoMoves, removals, afterMergeReadFrom } = saved;
  const kept = { runLog: unlessEmpty(runLogAsRead(runLog)), ciSpend: unlessEmpty(ciSpend), ciBudget, interventions, allowance, claudeLogin, repoHolds, repoMoves, removals, afterMergeReadFrom, publish: saved.publish, writers: saved.writers?.map(writerAsRead) };
  const present = Object.fromEntries(Object.entries(kept).filter(([, value]) => value !== undefined && value !== null));
  return { entries: (saved.entries ?? []).map(entryAsRead), max: saved.max ?? max, paused: saved.paused ?? true, ...present };
}

export function emptyQueue(max: number): Queue {
  return { entries: [], max, paused: true };
}

/** Write `queue` whole as the one file at `path`, the form an older release reads: beside it, then renamed over it. The board itself saves through `queue-store/files.ts`. */
export function saveQueue(path: string, queue: Queue): void {
  mkdirSync(dirname(path), { recursive: true });
  const next = `${path}.next`;
  writeFileSync(next, `${JSON.stringify(queue, writtenForm)}\n`);
  renameSync(next, path);
}

/**
 * Change the writer run `id`, if there is one.
 * @param queue the board's queue of runs
 * @param id the writer run's id
 * @param change the change to make to the run
 */
const replaceWriter = (queue: Queue, id: string, change: WriterChange): Queue =>
  ({ ...queue, writers: (queue.writers ?? []).map((run) => (run.id === id ? change(run) : run)) });

const findWriter = (queue: Queue, id: string): WriterRun | undefined => (queue.writers ?? []).find((run) => run.id === id);

/**
 * The run without its wait: the agent it waited on has ended, or has its answer. PURE.
 * @param given the writer run, with its wait
 * @param given.waiting the wait the run is left without
 */
const notWaiting = ({ waiting: _answered, ...run }: WriterRun): WriterRun => run;

/**
 * Add a new-ticket request, queued, with the model and effort it runs on. At most {@link MAX_WRITER_RUNS} are unfinished at once: a fourth is refused,
 * naming why, so a person clears one first. The board's own After-merge check runs are not new-ticket requests: they neither count toward the cap nor are held by it. PURE.
 * @param queue the board's queue of runs
 * @param request the new-ticket request to queue
 * @param now the time it is queued
 */
export function queueWriter(queue: Queue, request: Pick<WriterRun, "id" | "request" | "mode" | "placement" | "form" | "model" | "effort"> & Partial<Pick<WriterRun, "ticket" | "startedFrom" | "boardRecords" | "team" | "checks" | "from" | "check" | "minutes" | "queueAfter" | "retryOf" | "agent" | "capFree">>, now: number): Queue {
  const open = (queue.writers ?? []).filter((run) => run.phase !== "finished" && !isCheckRun(run.mode)).length;
  if (!isCheckRun(request.mode) && open >= MAX_WRITER_RUNS) throw new Error(`${MAX_WRITER_RUNS} new-ticket requests are unfinished already: finish or stop one before you add another`);
  const run: WriterRun = { ...request, phase: "queued", queuedAt: now, tickets: [] };
  return { ...queue, writers: [...(queue.writers ?? []), run] };
}

/**
 * The writer run that starts now: the first queued one, when a worker slot is free. A person's request waits for no Pause: they just asked for it, a `check_here` (HEY-580) among them, which still waits for the allowance and the login. The board's own check runs (A11-302) and its retries of a failed request (A11-494) do wait for it. A check run or a retry also waits while the allowance is spent or the Claude login has expired.
 * @param queue the board's queue of runs
 * @param now the pool's clock, when it gives one
 */
export function writerToStart(queue: Queue, now?: number): WriterRun | undefined {
  if (slotsHeld(queue) >= queue.max) return undefined;
  return (queue.writers ?? []).find((run) => run.phase === "queued" && !(((queue.paused && run.mode !== "here") || isAllowanceHolding(queue, now) || hasLoginHold(queue)) && (isCheckRun(run.mode) || run.retryOf !== undefined)));
}

export const markWriterStarting = (queue: Queue, id: string, now: number): Queue =>
  replaceWriter(queue, id, (run) => ({ ...run, phase: "starting", startedAt: now }));

/**
 * The copy of atomaut a new-ticket run is started with (A11-169), recorded as `recordToolPin` records a ticket run's.
 * @param queue the board's queue of runs
 * @param id the writer run's id
 * @param pin the copy of atomaut the run starts with
 */
export const recordWriterPin = (queue: Queue, id: string, pin: ToolPin): Queue =>
  replaceWriter(queue, id, (run) => ({ ...run, toolRoot: pin.toolRoot, ...(pin.toolVersion !== undefined && { toolVersion: pin.toolVersion }) }));

export const markWriterRunning = (queue: Queue, id: string, given: WriterPlace): Queue =>
  replaceWriter(queue, id, (run) => ({ ...run, phase: "running", workspace: given.workspace, pane: given.pane }));

/**
 * The agent was seen working: a quick run is under way, so one that then goes idle with no outcome has stopped.
 * @param queue the board's queue of runs
 * @param id the writer run's id
 */
export const observeWriter = (queue: Queue, id: string): Queue =>
  replaceWriter(queue, id, (run) => (run.seenWorking === true ? run : { ...run, seenWorking: true }));

/**
 * A grill run's agent has ended its turn with no outcome, so it waits for the person to answer in its terminal, with `question` as the question. A
 * run already waiting keeps its question and its time: the same question is no change, so the file is not rewritten each pass. PURE.
 * @param queue the board's queue of runs
 * @param id the writer run's id
 * @param given the question the agent asks the person, and the pool's clock
 * @param given.question the question the agent asks the person
 * @param given.now the pool's clock
 */
export const writerWaiting = (queue: Queue, id: string, given: WriterWaitingGiven): Queue => {
  const { question, now } = given;
  return replaceWriter(queue, id, (run) => (run.waiting?.question === question ? run : { ...run, waiting: { question, since: now } }));
};

/**
 * The person answered a grill run's question and its agent works again: the run is no longer waiting, and its working clock starts again, so the grill
 * limit counts from the answer. A run that is not waiting is unchanged. PURE.
 * @param queue the board's queue of runs
 * @param id the writer run's id
 * @param now the pool's clock
 */
export const writerResumed = (queue: Queue, id: string, now: number): Queue =>
  replaceWriter(queue, id, (run) => (run.waiting === undefined ? run : { ...notWaiting(run), startedAt: now }));

/**
 * The writer run ended (A11-135): it finished, with the tickets it created, shown as links, and why it failed when it did. A ticket made before a failure
 * stays made and is shown with it. A run that asked for its tickets to be queued records how that went (A11-420). PURE.
 * @param queue the board's queue of runs
 * @param id the writer run's id
 * @param given the tickets the run made, why it failed when it did, how its tickets were queued, and the pool's clock
 * @param given.ended the tickets the run made, why it failed when it did, and how its tickets were queued
 * @param given.now the pool's clock
 */
export function writerEnded(queue: Queue, id: string, given: WriterEndedGiven): Queue {
  const { ended, now } = given;
  return replaceWriter(queue, id, (run) => ({ ...notWaiting(run), phase: "finished", finishedAt: now, tickets: ended.tickets, failure: ended.failure,
    ...(ended.afterWriting !== undefined && { afterWriting: ended.afterWriting }) }));
}

/**
 * The writer run failed: it holds no slot, and the tickets it had made are kept as they are.
 * @param queue the board's queue of runs
 * @param id the writer run's id
 * @param given why the run failed, and the pool's clock
 * @param given.failure why the run failed
 * @param given.now the pool's clock
 */
export function writerFailed(queue: Queue, id: string, given: WriterFailedGiven): Queue {
  const { failure, now } = given;
  return replaceWriter(queue, id, (run) => ({ ...notWaiting(run), phase: "finished", finishedAt: now, failure }));
}

/**
 * The tickets the board had filed for a run that ended while it was filing them (HEY-285): a finished run shows them.
 * @param queue the queue the run is on
 * @param id the run's id
 * @param tickets the tickets its record holds
 */
export const writerFiled = (queue: Queue, id: string, tickets: readonly WriterTicket[]): Queue => replaceWriter(queue, id, (run) => ({ ...run, tickets }));

/** The failure a writer run the person stopped begins with: a sweep that reads it leaves the run's tickets as the person left them (A11-498). */
export const STOPPED_ON_THE_BOARD = "stopped on the board";

/**
 * The person stopped the writer run. Its workspace is closed by the caller, and the tickets it already made stay, unqueued (A11-420).
 * @param queue the board's queue of runs
 * @param id the writer run's id
 * @param given the pool's clock, and the tickets the run made and the problem the stop met, if any
 * @param given.now the pool's clock
 * @param given.stopped the tickets the run made, and the problem the stop met, if any
 */
export const stopWriter = (queue: Queue, id: string, given: WriterStoppedGiven): Queue => {
  const { now, stopped = { tickets: [], problem: null } } = given;
  return replaceWriter(queue, id, (run) => (run.phase === "finished" ? run : { ...notWaiting(run), phase: "finished", finishedAt: now, tickets: stopped.tickets, failure: joined(STOPPED_ON_THE_BOARD, stopped.problem),
    ...(run.queueAfter !== undefined && { afterWriting: notQueued("the request was stopped on the board") }) }));
};

/**
 * The failure text from its parts, with the empty ones left out, or undefined when none is left. PURE.
 * @param parts the parts of the failure text, each one or null when there is none
 */
export const joined = (...parts: readonly (string | null)[]): string | undefined => {
  const text = parts.filter((part): part is string => part !== null).join("; ");
  return text === "" ? undefined : text;
};

/**
 * Remove a finished writer run from the board. A run still under way is stopped first.
 * @param queue the board's queue of runs
 * @param id the writer run's id
 */
export function dismissWriter(queue: Queue, id: string): Queue {
  const run = findWriter(queue, id);
  if (run === undefined) return queue;
  if (run.phase !== "finished") throw new Error("stop the new-ticket request before you dismiss it");
  return { ...queue, writers: keptWriters(queue.writers ?? [], (other) => other.id !== id) };
}

/**
 * Remove finished new-ticket requests from the board in one step (the notification centre's Clear all): the ones in `ids`, which are the ones the person was shown, or every one when no ids are
 * named. A run still under way, one the person was not shown (it finished after the page last read), and the board's own check runs, stay. PURE.
 * @param queue the board's queue of runs
 * @param ids the ids of the runs the person was shown, or none to name every run
 */
export function dismissFinishedWriters(queue: Queue, ids?: readonly string[]): Queue {
  const isNamed = (run: WriterRun): boolean => ids === undefined || ids.includes(run.id);
  const kept = keptWriters(queue.writers ?? [], (run) => run.phase !== "finished" || isCheckRun(run.mode) || !isNamed(run));
  return { ...queue, writers: kept };
}

/**
 * The writer run `id`, or undefined.
 * @param queue the board's queue of runs
 * @param id the writer run's id
 */
export const writerOf = (queue: Queue, id: string): WriterRun | undefined => findWriter(queue, id);
