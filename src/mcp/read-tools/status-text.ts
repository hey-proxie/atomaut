/**
 * The words of `board_status`'s concise answer when the board answers: the slots and runs, what holds them, the last start and hour, the load, the host, and why each queued run waits.
 */

import { idleFillText } from "../../ticket-mode/board-view/idle-fill-text.ts";
import { minuteText } from "../../ticket-mode/board-load/words.ts";
import { eventSourceLines, liveRuns, slotFreeRuns, slotsTaken } from "../board/board-reads.ts";
import type { HealthRead } from "../board/board-reads.types.ts";
import { agoWords, CONCISE_BYTES, fitLines, oneLine } from "../cap.ts";
import { hostLines } from "../logs/host-lines.ts";
import { queuedReason } from "../tickets/queued-reason.ts";
import { shortRunLines } from "../attention/short-run-waiting.ts";
import type { DetailFigures, SlotFigures, StatusReads, SummaryFigures } from "./status-text.types.ts";
import type { BoardSignal } from "../../ticket-mode/board-signals/store.types.ts";
import type { RunFigures } from "../../ticket-mode/instance-health/health-figures.types.ts";

const MINUTE_MS = 60_000;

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
  const free = runs?.freeSlots ?? Math.max(0, queue.max - slotsTaken(queue));
  const head = [...summaryLines({ reads, live, free, queued: queued.length, runs, now }), ...detailLines({ reads, queued: queued.length, now })].join("\n");
  return fitLines(head, queued.map((entry) => `  ${entry.ticket.key}: ${oneLine(queuedReason(entry, { queue, health, free }), 140)}`), { limit: CONCISE_BYTES });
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
function summaryLines({ reads, live, free, queued, runs, now }: SummaryFigures): string[] {
  const { queue, config, health, healthFailure } = reads;
  return [
    `Board: active, version ${config?.version ?? queue.update?.version ?? "unknown"}, ${queue.paused === true ? "PAUSED" : "not paused"}`,
    ...slotLines(queue, { free, config }),
    `Runs: ${live} running, ${queued} queued${runs === undefined ? "" : ` (${runs.startable} startable)`}`,
    ...holdingLines(runs),
    ...(queue.idleFill === undefined ? [] : [idleFillText(queue.idleFill)]),
    `Last start: ${runs === undefined ? "unknown" : lastStartWords(runs.sinceLastStartMs, now)}`,
    hourLine(health, healthFailure),
  ];
}

/** The slots of `queue` with `free` of them free, where the number comes from by `config`, and the waiting runs that hold none. PURE. */
function slotLines(queue: StatusReads["queue"], { free, config }: SlotFigures): string[] {
  return [`Slots: ${Math.max(queue.max - free, slotsTaken(queue))} of ${queue.max} used, ${free} free${maxWords(queue.max, config)}`, ...noSlotLines(queue)];
}

/**
 * Where the number in force comes from (HEY-447), after the slots; nothing from a board that does not say. PURE.
 * @param max the number in force
 * @param config what `/api/config` answered, or null when it was not read
 */
function maxWords(max: number, config: StatusReads["config"]): string {
  const source = config?.maxSource;
  if (source === undefined) return "";
  if (source === "host.json") return `. ${max} is tickets.max in host.json. set_max changes it`;
  if (source === "built-in default") return `. ${max} is the built-in default: tickets.max is not set. set_max changes it`;
  return `. ${max} is the board's own saved number (queue.json)${hostMaxWords(max, config?.hostMax)}. set_max changes it`;
}

/** What `tickets.max` (`hostMax`) gives beside the saved number `max`, or nothing when the board does not say. PURE. */
function hostMaxWords(max: number, hostMax: number | undefined): string {
  if (hostMax === undefined) return "";
  return hostMax === max ? `; tickets.max gives ${max} too` : `; tickets.max gives ${hostMax} and is not in force`;
}

/** The waiting runs of `queue` that hold no slot (HEY-447), so more live runs than slots used is explained; no line when there is none. PURE. */
function noSlotLines(queue: StatusReads["queue"]): string[] {
  const keys = slotFreeRuns(queue);
  return keys.length === 0 ? [] : [`${keys.length} waiting run${keys.length === 1 ? " holds" : "s hold"} none: ${keys.join(", ")}`];
}

/**
 * The rest of the status: the board's load and event sources, the host, the pressure causes, the short runs and the queued heading. PURE.
 * @param detail the reads, the queued runs count, and the time
 * @param detail.reads the board's reads
 * @param detail.queued the runs queued
 * @param detail.now the time (ms) the status is read at
 */
function detailLines({ reads, queued, now }: DetailFigures): string[] {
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
 * @param sinceMs the time (ms) since the last start, or null for none
 * @param now the time (ms) the status is read at
 */
function lastStartWords(sinceMs: number | null, now: number): string {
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
  if (health === null) return `Last hour: unknown (/api/health: ${failure === null ? "not served" : failure})`;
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
