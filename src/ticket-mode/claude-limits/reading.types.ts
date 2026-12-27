// @ts-check
/** The types of the reading of the Claude allowance. */
import type { LimitWindow } from "../review-limits/codex-limits.types.ts";
import type { WindowKey } from "../review-limits/limit-rules.types.ts";

/** The `statusLine` of Claude Code's settings. */
export type StatusLineSetting = Readonly<{ type: "command"; command: string }>;

/** One window of an allowance, with when it was read (epoch ms). */
export type ReadWindow = LimitWindow & Readonly<{ at: number }>;

/** What is read of an allowance: each window on its own, since either can be missing. */
export type ReadWindows = Readonly<Partial<Record<WindowKey, ReadWindow>>>;

/** A run's file of the status line: its text and when it was written (epoch ms). */
export type LimitsText = Readonly<{ at: number; text: string }>;

/** The `rate_limits` of a status line's text, as it is read before it is checked. */
export type StatusText = { rate_limits?: { five_hour?: unknown; seven_day?: unknown } };

/** One window of a status line's text, as it is read before it is checked: its percentage used and its reset time in seconds. */
export type StatusWindow = { used_percentage?: unknown; resets_at?: unknown };
