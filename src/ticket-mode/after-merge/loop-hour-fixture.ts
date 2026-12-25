// @ts-check
/**
 * module: an hour of minutes and page draws for the `loop-hour` checks (HEY-42): every minute live and fast, every sidebar page opened, unless a check says otherwise.
 */
import type { LoopMinute } from "../instance-health/loop-minute.types.ts";
import type { StoredDraw } from "../page-reports/page-draws.types.ts";
import type { LoopReadings } from "./loop-hour.ts";
import { SIDEBAR_PAGE_READS, type SidebarPage } from "./sidebar-reads.ts";

export const MINUTE = 60_000;
/** The end of the hour the fixtures make. */
export const NOW = Date.parse("2026-12-16T14:40:00Z");
/** How far apart the instance writes its minutes: the timer runs a little over a minute. */
const SPACING_MS = 60_001;
export const PAGES = Object.keys(SIDEBAR_PAGE_READS) as SidebarPage[];
const EVERY_PATH = [...new Set(PAGES.flatMap((page) => SIDEBAR_PAGE_READS[page]))];

/** How a fixture's hour differs from a fast one with a run live: `minute` changes the line that ended `ago` minutes before the newest, or drops it (null). */
export type HourShape = Readonly<{ minute?: (ago: number, line: LoopMinute) => LoopMinute | null; opened?: readonly SidebarPage[]; end?: number }>;

/** The readings of the hour that ends at `end`: a run live in each minute, every read 10 ms, the board's hour figure 30 ms, and each of `opened` drawn half way through. `minute` reshapes a line. */
export function hourOf({ minute = (_ago, line) => line, opened = PAGES, end = NOW }: HourShape = {}): LoopReadings {
  const minutes = Array.from({ length: 60 }, (_, ago) => minute(ago, fastLine(end - ago * SPACING_MS))).filter((line) => line !== null);
  return { minutes: minutes.reverse(), draws: opened.map((page): StoredDraw => ({ page, kind: "navigation", ms: 200, skeleton: false, at: end - 30 * MINUTE })) };
}

/** A minute that ended at `at`, with a run live and everything fast. */
const fastLine = (at: number): LoopMinute => ({ at, p99Ms: 1, live: 1, boardHourP99Ms: 30, forwarded: {}, reads: Object.fromEntries(EVERY_PATH.map((path) => [path, [10]])) });

/** A minute shape that puts `durations` of `path` in the line that ended `at` minutes ago. */
export const readAt = (at: number, path: string, ...durations: number[]) => (ago: number, line: LoopMinute): LoopMinute => (ago === at ? { ...line, reads: { ...line.reads, [path]: durations } } : line);
