import type { Peaks } from "./peaks.types.ts";

/** A key whose old peaks were dropped, with the largest of them and what was named, both for one job when they are compared so. */
export type DroppedKey = Readonly<{ key: string; largestBytes: number; namedBytes: number; isPerJob: boolean }>;

/** What an ask named: its memory, and its jobs when it said them. */
export type Named = Readonly<{ named: number; jobs: number | undefined }>;

/** The peaks that stay, and the keys that lost their old ones. */
export type Sifted = Readonly<{ peaks: Peaks; dropped: readonly DroppedKey[] }>;
