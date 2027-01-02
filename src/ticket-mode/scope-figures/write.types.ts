import type { MemorySeams } from "../host-memory/reading.types.ts";

/** What the board reads to write its scope figures: the runs' slice, the host's files, and the release it runs. */
export type ScopeFiguresReads = Pick<MemorySeams, "sliceDir" | "list" | "read"> & Readonly<{ release: string }>;

/** What one scope's files say; a figure that could not be read is absent. */
export type ScopeFigures = Readonly<{ waitUsec?: number; throttledUsec?: number; periods?: number; stopped?: number }>;

/** One run: its unit, the time in its scope's name, and what its run scope and its bare scope say. */
export type RunFigures = Readonly<{ unit: string; since: number; run: ScopeFigures; bare: ScopeFigures }>;

/** The host's CPU pressure; a figure that could not be read is absent. */
export type HostPressure = Readonly<{ cpuSomeUsec?: number; cpuSomeAvg300?: number }>;

/** The host line's figures. */
export type HostFigures = HostPressure & Readonly<{ release: string; runs: number }>;

/** A board's writes: when the last began, and the one under way, or null. */
export type FiguresState = { at: number; pending: Promise<void> | null };

/** A made-up slice: the names it lists and the files it holds. */
export type MadeSlice = { names: string[]; files: Record<string, string> };

/** What a test's board reads: a made slice, and seams in place of its own. */
export type BoardMade = { made?: MadeSlice; seams?: Partial<ScopeFiguresReads> };
