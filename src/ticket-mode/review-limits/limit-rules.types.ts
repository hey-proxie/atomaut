import type { LimitReading, LimitWindow } from "./codex-limits.types.ts";

/** Which of the plan's two windows. */
export type WindowKey = "fiveHour" | "week";

/** A window that was read, with which one it is. */
export type KeyedWindow<Window extends LimitWindow> = Readonly<{ key: WindowKey; window: Window }>;

/** A window that is spent, by name. */
export type SpentWindow = Readonly<{ name: string; window: LimitWindow }>;

/** When a window runs out at the last hours' pace (epoch ms, never before the time asked), or that it lasts until its reset, or that there are too few readings to say. */
export type Pace = number | "lasts" | "unknown";

/** What a pace is worked out from: the readings read, and the time asked about (epoch ms). */
export type PaceGiven = { history: readonly LimitReading[]; now: number };

/** A window with when it was read (epoch ms). */
export type TimedWindow = LimitWindow & Readonly<{ at: number }>;
