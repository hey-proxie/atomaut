/**
 * The types of `check-in-burst.e2e.test.ts`.
 */
import type { Throwaway } from "../../../scripts/loop-load-program/instance.types.ts";

/** The board a burst is run against, its folder and the port its inspector opens on. */
export type BurstRun = Readonly<{ board: Throwaway; directory: string; inspectPort: number }>;

/** A thread a profile was taken of. */
export type ProfiledThread = Readonly<{ thread: string }>;
