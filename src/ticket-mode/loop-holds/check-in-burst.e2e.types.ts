/**
 * The types of `check-in-burst.e2e.test.ts`.
 */
import type { Throwaway } from "../../../scripts/loop-load-program/instance.types.ts";

/** The board a burst is run against, its folder and the port its inspector opens on. */
export type BurstRun = Readonly<{ board: Throwaway; directory: string; inspectPort: number }>;

/** What one test asks of a run: the command line's own options, and the line its bursts end with. */
export type Form = Readonly<{ options: readonly string[]; ends: string }>;

/** What a test holds of a run against the board it started. */
export type Asserted = (run: BurstRun) => Promise<void>;

/** A thread a profile was taken of. */
export type ProfiledThread = Readonly<{ thread: string }>;
