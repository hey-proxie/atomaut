import type { CodexLimits } from "./codex-limits.types.ts";
import type { Pace, WindowKey } from "./limit-rules.types.ts";

/** What is reported of the limits: the newest reading, the pace of each window, and whether Claude Code is set to review while Codex is spent. */
export type ReviewLimits = Readonly<{ limits: CodexLimits; pace: Readonly<Record<WindowKey, Pace>>; fallback: boolean }>;

/** The line, and what it amounts to: `short` when a limit is spent or runs out before its reset, `unknown` when no current reading says, else `read`. */
export type LimitsSaid = Readonly<{ line: string; state: "read" | "unknown" | "short" }>;

/** What decides what follows a limit that is spent or runs short. */
export type Following = Pick<ReviewLimits, "fallback">;

/** A session file a test writes, with the time it was last written (epoch ms) and its text. */
export type SessionFile = { writtenAt: number; text: string };
