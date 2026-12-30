import type { QueuePort } from "../converse.types.ts";
import type { selftestDue } from "./due.ts";
import type { ChangedFilesSeam } from "./due.types.ts";
import type { SelftestReading } from "./judge.types.ts";
import type { SelftestPaths, SelftestState } from "./selftest-state.types.ts";
import type { createRecorder } from "./send.ts";
import type { SeatRoster } from "./send.types.ts";

/** The result of a tick: the lines it prints, and the report `ceo` is owed when there is one. */
export type TickOutcome = { lines: string[]; report: string | null; };

/** The options a tick decides whether to run with: the release, the clock and the ports. */
export type TickOptions = { env?: Readonly<Record<string, string | undefined>>; home?: string; now?: () => number; current: string | null; changedFiles?: ChangedFilesSeam; queue?: QueuePort; queuePath?: string; agents?: SeatRoster; recorder?: ReturnType<typeof createRecorder>; };

/** What the tick knows when it skips a run. */
export type SkipRunInput = { path: string; state: SelftestState; current: string | null; due: ReturnType<typeof selftestDue>; };

/** What the tick knows when it settles a run that was sent. */
export type SettleSentInput = { paths: SelftestPaths; state: SelftestState; current: string; at: number; reading: SelftestReading; reason: string; };

/** What a pending run is settled with: where it writes, its state, and the clock and queue it is read with. */
export type SettlePendingInput = { paths: SelftestPaths; state: SelftestState; at: number; queue?: QueuePort; queuePath?: string; };
