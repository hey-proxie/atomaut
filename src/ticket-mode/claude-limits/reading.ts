// @ts-check
/**
 * The Claude allowance as the board's own runs' status lines last said it (HEY-497). It needs no login and makes no request: each live run keeps its own file, and the files are merged window by window.
 */
import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";

import { batchDirectory, publishDirectory } from "../pool/pool-paths.ts";
import { isLive, isWriterLive, LIVE, type Queue } from "../queue/queue-entries-and-outcomes.ts";
import { SAME_WINDOW_MS, WINDOW_KEYS } from "../review-limits/limit-rules.ts";
import type { WindowKey } from "../review-limits/limit-rules.types.ts";
import type { TicketSettings } from "../settings/index.types.ts";
import { ticketDirectory, writerDirectory } from "../ticket-source/ticket-paths.ts";
import type { LimitsText, ReadWindow, ReadWindows, StatusText, StatusWindow } from "./reading.types.ts";
import { LIMITS_FILE } from "./status-line.ts";

/** The names of the windows in a status line's text. */
const TEXT_NAMES = { fiveHour: "five_hour", week: "seven_day" } as const;

/**
 * The allowance the files of the live runs of `queue` hold, or null when none holds a window.
 * @param queue the queue whose live runs are read
 * @param settings the settings whose state folder holds the runs' folders
 */
export async function readClaudeLimits(queue: Queue, settings: TicketSettings): Promise<ReadWindows | null> {
  const texts = await Promise.all(liveRunDirectories(queue, settings).map(textIn));
  return mergedLimits(texts.filter((each) => each !== null));
}

/**
 * The folders of the live runs, each once. PURE.
 * @param queue the queue whose runs are listed
 * @param queue.entries the ticket and batch runs
 * @param queue.publish the publish run
 * @param queue.writers the new-ticket runs
 * @param settings the settings whose state folder holds the runs' folders
 */
export function liveRunDirectories({ entries, publish, writers = [] }: Queue, settings: TicketSettings): string[] {
  const tickets = entries.filter(isLive).map(({ batch, ticket }) => (batch === undefined ? ticketDirectory(settings, ticket.key) : batchDirectory(settings, batch)));
  const publishing = publish !== undefined && LIVE.has(publish.phase) ? [publishDirectory(settings, publish.id)] : [];
  return [...new Set([...tickets, ...publishing, ...writers.filter(isWriterLive).map(({ id }) => writerDirectory(settings, id))])];
}

/** The status line's file in `directory`, or null when the run has written none. */
async function textIn(directory: string): Promise<LimitsText | null> {
  const path = join(directory, LIMITS_FILE);
  try {
    const [{ mtimeMs }, text] = await Promise.all([stat(path), readFile(path, "utf8")]);
    return { at: mtimeMs, text };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

/**
 * Each window of the `texts`: the latest reset wins, and among the readings of that reset the highest use, since use only rises within a window. Its time is that of the newest file that holds it. PURE.
 * @param texts the files of the runs
 */
export function mergedLimits(texts: readonly LimitsText[]): ReadWindows | null {
  const readings = texts.map(windowsIn);
  const merged = WINDOW_KEYS.flatMap((key) => {
    const window = mergedWindow(readings.flatMap((each) => each[key] ?? []));
    return window === null ? [] : [[key, window] as const];
  });
  return merged.length === 0 ? null : Object.fromEntries(merged);
}

function mergedWindow(windows: readonly ReadWindow[]): ReadWindow | null {
  if (windows.length === 0) return null;
  const resetsAt = Math.max(...windows.map((window) => window.resetsAt));
  const same = windows.filter((window) => resetsAt - window.resetsAt <= SAME_WINDOW_MS);
  return { resetsAt, usedPercent: Math.max(...same.map(({ usedPercent }) => usedPercent)), at: Math.max(...same.map(({ at }) => at)) };
}

/** The windows the file written `at` states in its `text`; a text that is no JSON, and a window with a missing figure, give none. PURE. */
function windowsIn({ at, text }: LimitsText): ReadWindows {
  const limits = parsed(text)?.rate_limits;
  const windows = WINDOW_KEYS.flatMap((key: WindowKey) => {
    const { used_percentage: used, resets_at: resets } = (limits?.[TEXT_NAMES[key]] ?? {}) as StatusWindow;
    return Number.isFinite(used) && Number.isFinite(resets) ? [[key, { at, usedPercent: used as number, resetsAt: (resets as number) * 1000 }] as const] : [];
  });
  return Object.fromEntries(windows);
}

function parsed(text: string): StatusText | null {
  try {
    return JSON.parse(text) as StatusText | null;
  } catch (error) {
    void error;
    return null;
  }
}
