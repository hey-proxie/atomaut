// @ts-check
/** The types of the board's own load: a stall it caused, a whole minute, and the view of the load. */
import type { BoardShare, OwnResource } from "./share.types.ts";

/** A stall of the host the board was the main cause of, at the last look that saw it. */
export type OwnStall = Readonly<{ at: number; on: OwnResource; share: number }>;

/** One whole minute: when it ended, the bytes the board's threads wrote (null where they cannot be read), and the longest its loop was held, in ms. */
export type LoadMinute = Readonly<{ endedAt: number; writtenBytes: number | null; blockMs: number }>;

/** The board's load: the last whole minutes, newest last, its share of the host's disk and CPU over the last half minute, and the last stall of each kind that it caused. */
export type BoardLoadView = Readonly<{ minutes: readonly LoadMinute[]; share: BoardShare | null; ownStalls: readonly OwnStall[]; serviceCpuUsec?: number }>;
