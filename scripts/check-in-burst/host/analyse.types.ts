/**
 * The types of `analyse-program.ts`.
 */
import type { Burst } from "../burst.types.ts";
import type { Split } from "./parts.types.ts";

/** A stretch of a profile, in its own µs. */
export type Stretch = { from: number; to: number };

/** The stretch one sample of a profile ends, and whether the thread was idle in it. */
export type Gap = Readonly<Stretch & { isIdle: boolean }>;

/** A stretch one thread was busy without a break, on the host's clock, and what ran in it. */
export type BusyStretch = Readonly<{ thread: string; from: number; to: number; ms: number; running: string }>;

/** One burst as it is read: its calls split, the holds beside them, the board's own time of `/api/host` in its minute, the calls that failed and the late reads its answers said. */
export type BurstReading = Readonly<{ number: number; isProfiled: boolean; hasProfile: boolean; isVoid: boolean; calls: readonly Split[]; holds: readonly BusyStretch[]; boardHostMs: readonly number[]; failed: number; latePhrases: number }>;

/** What the folder of a run holds that every burst is read with. */
export type RunFiles = Readonly<{ folder: string; holds: readonly BusyStretch[] }>;

/** What `board.json` of a run says. */
export type BoardFile = Readonly<{ root: string }>;

/** What `caller.json` of a run says. */
export type CallerFile = Readonly<{ bursts: readonly Burst[] }>;

/** A count of one burst. */
export type Count = (burst: BurstReading) => number;

/** A late call, and the board thread's holds during it. */
export type LateCall = Readonly<{ call: Split; holds: readonly BusyStretch[] }>;
