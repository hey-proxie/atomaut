// @ts-check

import { find, isLive, LIVE, writerLive, type Entry, type Queue } from "./queue-entries-and-outcomes.ts";
import { logEvent, type RequeueWhy } from "./run-log.ts";
import { withoutKeys } from "../../lib/without-keys.ts";

/**
 * The copy of atomaut a run was prepared with: the version folder its hooks and brief commands name (`toolRoot`, the real `<tool>/versions/<tag>` path) and that folder's
 * version (`toolVersion`). Recorded when a run or a round starts, so an update that moves `current` leaves it on the copy it began with, and the folder is kept until no live or parked run names it.
 */
export type ToolPin = Readonly<{ toolVersion?: string; toolRoot: string }>;

/** A conventions plugin's install as a run's session got it: its files' folder and the commit it was installed at, so `doctor` can say a refresh rewrote the folder under the run. */
export type PluginCopy = Readonly<{ plugin: string; path: string; commit: string | null }>;

/** Set on a run the board stopped and re-queued for a breaking update: when, and the release it waits for. Dropped when its round starts. */
export type StoppedForUpdate = Readonly<{ at: number; target: string }>;

/**
 * The version folders the queue's runs hold: those of every entry that is live or still has a workspace (a parked run is answered in its old settings), of the live publish run, and of the live
 * new-ticket runs, each once. `update` keeps a folder in this list. PURE.
 * @param queue the queue whose runs hold the version folders
 */
export function toolRootsInUse(queue: Queue): string[] {
  const held = queue.entries.filter((entry) => isLive(entry) || entry.workspace !== undefined).map((entry) => entry.toolRoot);
  const publish = queue.publish !== undefined && keepsToolRoot(queue.publish) ? [queue.publish.toolRoot] : [];
  const writers = (queue.writers ?? []).filter((run) => writerLive(run) || run.workspace !== undefined).map((run) => run.toolRoot);
  return [...new Set([...held, ...publish, ...writers].filter((root): root is string => root !== undefined))];
}

/**
 * Whether the publish run still holds its version folder: it is live, or it still has a workspace. PURE.
 * @param publish the queue's publish run
 * @returns whether the run holds a version folder
 */
function keepsToolRoot(publish: NonNullable<Queue["publish"]>): boolean {
  return LIVE.has(publish.phase) || publish.workspace !== undefined;
}

/** A run that holds a version folder, by the name a person knows it by. */
export type HeldRun = Readonly<{ run: string; toolVersion: string | null; toolRoot: string }>;

/**
 * Every run that reads the host file on the version it holds: the live and parked ticket runs ({@link runVersions}), and the publish run and new-ticket runs that hold a folder. PURE.
 * @param queue the queue whose runs are listed
 */
export function heldRuns(queue: Queue): HeldRun[] {
  const publish = queue.publish !== undefined && keepsToolRoot(queue.publish) ? [{ run: `publish ${queue.publish.id}`, ...queue.publish }] : [];
  const writers = (queue.writers ?? []).filter((run) => writerLive(run) || run.workspace !== undefined).map((writer) => ({ run: `new ticket ${writer.id}`, ...writer }));
  const tickets = runVersions(queue).map((entry) => ({ run: entry.key, ...entry }));
  return [...tickets, ...publish, ...writers].flatMap(({ run, toolVersion, toolRoot }) => (toolRoot === null || toolRoot === undefined ? [] : [{ run, toolVersion: toolVersion ?? null, toolRoot }]));
}

/** A run `doctor` lists with the copy of atomaut it was started on. */
export type RunVersion = Readonly<{ key: string; toolVersion: string | null; toolRoot: string | null; pluginCopy: readonly PluginCopy[] }>;

/**
 * Each live or parked run with the version it holds: a batch's tickets share one run and are listed once, as the first ticket of the batch. A run recorded before pins existed has no version. PURE.
 * @param queue the queue whose live and parked runs are listed
 */
export function runVersions(queue: Queue): RunVersion[] {
  const seen = new Set<string>();
  return queue.entries.filter((entry) => isLive(entry) || entry.workspace !== undefined).flatMap((entry): RunVersion[] => {
    const run = entry.batch === undefined ? `ticket:${entry.ticket.key}` : `batch:${entry.batch}`;
    if (seen.has(run)) return [];
    seen.add(run);
    return [{ key: entry.ticket.key, toolVersion: entry.toolVersion ?? null, toolRoot: entry.toolRoot ?? null, pluginCopy: entry.pluginCopy ?? [] }];
  });
}

/**
 * The copy of atomaut a run is started with: its hooks and commands are written naming `pin.toolRoot`, so that is what the entry records, for each of `keys` (a batch's tickets
 * share one run). It replaces an earlier run's pin, since a new round is a new start. A run that is not starting is left alone, so an answered park or a talk session keeps what it had.
 * @param queue the queue whose starting runs take the pin
 * @param keys the keys of the tickets in the run that is starting
 * @param pin the copy of atomaut to record
 */
export function recordToolPin(queue: Queue, keys: readonly string[], pin: ToolPin): Queue {
  const { toolVersion, toolRoot } = pin;
  return { ...queue, entries: queue.entries.map((entry) => {
    if (!keys.includes(entry.ticket.key) || entry.phase !== "starting") return entry;
    const rest = withoutKeys(entry, "toolVersion");
    return { ...rest, toolRoot, ...(toolVersion === undefined ? {} : { toolVersion }) };
  }) };
}

/**
 * The copy of atomaut the publish run is started with, recorded as {@link recordToolPin} records a ticket run's.
 * @param queue the queue whose publish run takes the pin
 * @param pin the copy of atomaut to record
 */
export const recordPublishPin = (queue: Queue, pin: ToolPin): Queue =>
  (queue.publish === undefined ? queue : { ...queue, publish: { ...queue.publish, toolRoot: pin.toolRoot, ...(pin.toolVersion === undefined ? {} : { toolVersion: pin.toolVersion }) } });

/**
 * The plugins' installs a starting run's session got, for each of `keys`. An empty list records nothing.
 * @param queue the queue whose starting runs get the installs
 * @param keys the keys of the tickets in the run that is starting
 * @param copies the plugins' installs the session got
 */
export function recordPluginCopy(queue: Queue, keys: readonly string[], copies: readonly PluginCopy[]): Queue {
  if (copies.length === 0) return queue;
  return { ...queue, entries: queue.entries.map((entry) => (keys.includes(entry.ticket.key) && entry.phase === "starting" ? { ...entry, pluginCopy: copies } : entry)) };
}

/** What a stopped run drops when it is queued again: what its live agent held, its idle clock and the board's resume of it among them, and a hold on the spent allowance. */
const runtimeFields = ["workspace", "pane", "startedAt", "finishedAt", "seenWorking", "waiting", "prompt", "declined", "working", "lastTerminal", "sessionWait", "fitWait", "sessionNote", "outcome", "tokens", "idleSince", "idleBackground", "resume", "allowance", "loginHeld"] as const;

/**
 * Why the board stopped a live run, and what the entry it queues again records of it: `record` is set on it, each field `drops` names goes with what its live agent held, and `session` is the Claude session its
 * agent had, when the pool learned it.
 */
type Stop = Readonly<{ now: number; why: RequeueWhy; record: Partial<Entry>; drops?: readonly (keyof Entry)[]; session?: string }>;

/**
 * A live run is stopped for a breaking update and queued again, with `stoppedForUpdate` saying when and for which release: see {@link requeueStopped}. PURE.
 * @param queue the queue holding the run
 * @param key the key of the run to stop
 * @param options the release the run waits for, the time the run is stopped at, and the Claude session the run's agent had
 * @param options.target the release the run waits for
 * @param options.now the time the run is stopped at
 * @param options.session the Claude session the run's agent had, when the pool learned it
 */
export const requeueForUpdate = (queue: Queue, key: string, { target, now, session }: { target: string; now: number; session?: string }): Queue =>
  requeueStopped(queue, key, { now: now, why: "update", record: { stoppedForUpdate: { at: now, target } }, session });

/**
 * A live run the board stopped is queued again where it was: the same ticket, plan, review round, branch records and worktrees, without what its live agent held, with `session` as the Claude
 * session its next round resumes and `record` saying why. It keeps its place in the queue and is marked interrupted, so it starts before the runs of its priority that were only waiting, and the log says why it was queued again. Only a live entry is changed. PURE.
 * @param queue the queue holding the run
 * @param key the key of the run to queue again
 * @param stop the stop: when it is queued again, why the run was stopped and what its entry records of it
 * @param stop.now the time the run is queued again at
 * @param stop.why the reason the run was stopped, as the log names it
 * @param stop.record the fields set on the entry as it is queued again
 * @param stop.drops the entry's fields dropped, besides the runtime ones, with what its live agent held
 * @param stop.session the Claude session the next round resumes, when the pool learned it
 */
export function requeueStopped(queue: Queue, key: string, { now, why, record, drops = [], session }: Stop): Queue {
  const entry = find(queue, key);
  if (entry === undefined || !isLive(entry)) return queue;
  const kept: Record<string, unknown> = { ...entry };
  for (const field of [...runtimeFields, ...drops]) delete kept[field];
  const requeued = { ...kept, ...(session !== undefined ? { session } : {}), ...record, phase: "queued", queuedAt: now, interruptedAt: now } as Entry;
  return logEvent({ ...queue, entries: queue.entries.map((e) => (e.ticket.key === key ? requeued : e)) }, key, { at: now, body: { kind: "requeued", why } });
}
