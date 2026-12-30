// @ts-check
import type { LoopMinute } from "../../instance-health/loop-minutes.ts";
import type { StoredDraw } from "../../page-reports/page-draws.ts";
import type { SidebarPage } from "./index.types.ts";

/** The `path` of one timed read of a sidebar page. */
export type PathRead = Readonly<{ path: string }>;

/** The last hour of minutes: those that fall in it, when it ends, and how many of its minutes had no run live or no line at all. */
export type Hour = Readonly<{ minutes: readonly LoopMinute[]; to: number; gap: number }>;

/** How a half of the verdict, or the verdict, is decided. */
export type Result = "passed" | "failed" | "undecided";
/** What one half came to, and the words that say why: the reading it passed or failed on, or what it lacks. */
export type Half = Readonly<{ result: Result; words: string }>;
/** A page's slowest read in the hour, or null for a page that is unmeasured. */
export type PageReading = Readonly<{ page: SidebarPage; slowest: Readonly<{ path: string; p99Ms: number }> | null }>;
/** The verdict over the hour from `from` to `to`. `why` says what kept it from being decided, and is empty once it is. */
export type LoopHourVerdict = Readonly<{ result: Result; why: string; from: number; to: number; loop: Half; navigation: Half; pages: readonly PageReading[] }>;

/** What the verdict is worked out from: the instance's minutes and the pages' draw reports. */
export type LoopReadings = Readonly<{ minutes: readonly LoopMinute[]; draws: readonly StoredDraw[] }>;

