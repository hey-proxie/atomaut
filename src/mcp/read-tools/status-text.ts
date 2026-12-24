/**
 * The words of `board_status`'s concise answer when the board answers: the slots and runs, what holds them, the last start and hour, the load, the host, and why each queued run waits.
 */

import { idleFillText } from "../../ticket-mode/board-view/idle-fill-text.ts";
import { runStatus, waitNote } from "../../ticket-mode/board-view/pull-status-and-notes.ts";
import type { ViewEntry } from "../../ticket-mode/board-view/view-types-and-filters.ts";
import type { HostRead } from "../../ticket-mode/host-route.ts";
import type { RunFigures } from "../../ticket-mode/health-figures.ts";
import type { BoardSignal } from "../../ticket-mode/board-signals/store.ts";
import { minuteText } from "../../ticket-mode/board-load/words.ts";
import { placeWords } from "../../ticket-mode/start-order/place-words.ts";
import { type ConfigRead, eventSourceLines, type HealthRead, liveRuns, type QueueRead } from "../board-reads.ts";
import { agoWords, CONCISE_BYTES, fitLines, oneLine } from "../cap.ts";
import { hostLines } from "../host-lines.ts";
import { shortRunLines } from "../attention/short-run-waiting.ts";

const MINUTE_MS = 60_000;

/** What a queued run's line says while the board holds every queued run on purpose: the reason itself is printed once, on the Holding line (A11-473). */
const HELD_BY_BOARD = "held by the board (see Holding)";

/** What `board_status` read: the queue, and each other read or null with why it failed. */
export type StatusReads = Readonly<{ queue: QueueRead; config: ConfigRead | null; health: HealthRead | null; healthFailure: string | null; host: HostRead | null; hostFailure: string | null; signals: readonly BoardSignal[] | null }>;

/**
 * The concise status of a board that answered. PURE.
 * @param reads the board's reads, each with why it failed when it did
 * @param now the time (ms) the status is read at
 */
export function statusText(reads: StatusReads, now: number): string {
  const { queue, health } = reads;
  const live = liveRuns(queue).length;
  const queued = queue.entries.filter(({ phase }) => phase === "queued");
  const runs = health?.figures?.runs;
  const free = runs?.freeSlots ?? Math.max(0, queue.max - live);
  const head = [...summaryLines({ reads, live, free, queued: queued.length, runs, now }), ...detailLines({ reads, queued: queued.length, now })].join("\n");
  return fitLines(head, queued.map((entry) => `  ${entry.ticket.key}: ${oneLine(queuedReason({ entry, queue, health, free }), 140)}`), { limit: CONCISE_BYTES });
}

/**
 * The first lines of the status: the board, its slots and runs, what holds it, the idle fill, the last start and the last hour. PURE.
 * @param summary the reads, the slots and runs counts, and the time
 * @param summary.reads the board's reads
 * @param summary.live the runs running now
 * @param summary.free the slots free now
 * @param summary.queued the runs queued
 * @param summary.runs the run figures of the health read, if it was read
 * @param summary.now the time (ms) the status is read at
 */
function summaryLines({ reads, live, free, queued, runs, now }: { reads: StatusReads; live: number; free: number; queued: number; runs: RunFigures | undefined; now: number }): string[] {
  const { queue, config, health, healthFailure } = reads;
  return [
    `Board: active, version ${config?.version ?? queue.update?.version ?? "unknown"}, ${queue.paused === true ? "PAUSED" : "not paused"}`,
    `Slots: ${queue.max - free} of ${queue.max} used, ${free} free`,
    `Runs: ${live} running, ${queued} queued${runs === undefined ? "" : ` (${runs.startable} startable)`}`,
    ...holdingLines(runs),
    ...(queue.idleFill === undefined ? [] : [idleFillText(queue.idleFill)]),
    `Last start: ${lastStartWords(runs?.sinceLastStartMs, now)}`,
    hourLine(health, healthFailure),
  ];
}

/**
 * The rest of the status: the board's load and event sources, the host, the pressure causes, the short runs and the queued heading. PURE.
 * @param detail the reads, the queued runs count, and the time
 * @param detail.reads the board's reads
 * @param detail.queued the runs queued
 * @param detail.now the time (ms) the status is read at
 */
function detailLines({ reads, queued, now }: { reads: StatusReads; queued: number; now: number }): string[] {
  const { queue, health } = reads;
  return [
    ...boardLoadLines(health), ...eventSourceLines(health),
    ...hostLines(reads.host, reads.hostFailure, { now }),
    ...pressureCauseLines(reads.signals, now),
    ...shortRunLines(queue, { health, host: reads.host }, now),
    ...(queued === 0 ? [] : ["Queued, and why each is not starting:"]),
  ];
}

/**
 * When a run last started, from how long ago the health figures say: unknown when they are unread, none since the board started when none has. PURE.
 * @param sinceMs the time (ms) since the last start, or null for none, or undefined when unread
 * @param now the time (ms) the status is read at
 */
function lastStartWords(sinceMs: number | null | undefined, now: number): string {
  if (sinceMs === undefined) return "unknown";
  if (sinceMs === null) return "none since the board started";
  return `${agoWords(now - sinceMs, now)} ago (${new Date(now - sinceMs).toISOString().slice(0, 16)}Z)`;
}

/** What the board wrote in the last minute and the longest its loop was held (HEY-274), as `health` says; no line when it does not. PURE. */
const boardLoadLines = (health: HealthRead | null): string[] => (health?.load ? [minuteText(health.load)] : []);

/**
 * The figures line of the last hour: outside calls that failed, loop holds and watchdog restarts. PURE.
 * @param health the health read, or null when it was not read
 * @param failure why the health read failed, or null
 */
function hourLine(health: HealthRead | null, failure: string | null): string {
  if (health === null) return `Last hour: unknown (/api/health: ${failure ?? "not served"})`;
  const calls = health.figures?.outsideCalls;
  const parts = [calls === undefined ? "outside calls unknown" : `${calls.failures} of ${calls.calls} outside calls failed`,
    health.figures ? `${health.figures.syncHolds.lastHour} loop holds` : "loop holds unknown",
    health.watchdog ? `${health.watchdog.restartsLastHour} watchdog restarts` : "0 watchdog restarts on record"];
  return `Last hour: ${parts.join(", ")}`;
}

/**
 * The line that says why the board holds every queued run on purpose, and for how long when it says so, or none when nothing holds (A11-473). PURE.
 * @param runs the run figures of the health read, if it was read
 */
function holdingLines(runs: RunFigures | undefined): string[] {
  if (!runs?.holding) return [];
  const forWords = typeof runs.holdingForMs === "number" ? ` (for ${Math.round(runs.holdingForMs / MINUTE_MS)} min)` : "";
  return [`Holding: ${runs.holding}${forWords}`];
}

/**
 * One line for each `pressure-cause` signal that stands (HEY-159): the run whose command holds the disk or CPU while starts wait. None when there is no signal or the signals could not be read (null). PURE.
 *
 * @param signals the board's signals, or null when they could not be read
 * @param now the time the status is read
 */
function pressureCauseLines(signals: readonly BoardSignal[] | null, now: number): string[] {
  return (signals ?? []).filter(({ kind }) => kind === "pressure-cause").map(({ reason, since }) => `Pressure cause: ${reason}${since === null ? "" : ` (since ${Math.max(0, Math.round((now - since) / MINUTE_MS))} min)`}`);
}

/**
 * Why a queued run is not starting, in the card's words: its place for the next free slot and why, when it can start and the board holds nothing on purpose (HEY-276); what the board's last pass held it for; that the board is paused; its wait note (a blocker, an overlap or a stack, which outlasts a board-wide hold); that the
 * board holds every queued run on purpose; else that it waits for a free slot when none is free, or for the board's next pass when one is (A11-473). PURE.
 * @param entry the queued run, with its `queue`, `health` and `free` slots
 * @param entry.entry the queued run
 * @param entry.queue the queue as the board holds it
 * @param entry.health the health read, or null when it was not read
 * @param entry.free the slots free now
 */
function queuedReason({ entry, queue, health, free }: { entry: ViewEntry; queue: QueueRead; health: HealthRead | null; free: number }): string {
  const holding = health?.figures?.runs.holding;
  if (entry.startPlace !== undefined && !holding) return placeWords(entry.startPlace);
  const held = health?.figures?.fill.held.find(({ key }) => key === entry.ticket.key)?.reason;
  const note = held ?? (queue.paused === true ? "the board is paused" : waitNote(entry, queue.entries));
  if (note !== null) return note;
  if (holding) return HELD_BY_BOARD;
  const status = runStatus(entry, queue.entries);
  if (status !== "queued") return status;
  return free === 0 ? "waits for a free slot" : "waits for the board's next pass";
}
