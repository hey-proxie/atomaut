import type { Hold } from "./decide.types.ts";

/** Why the board holds a pull request, as the label beside `hold:board` says it (HEY-694). */
export type ReasonLabel = "held by a person" | "waits for an answer" | "worker is fixing" | "review asked for changes" | "waits for review" | "kept failing in the queue" | "worker stopped";

/** A pull request whose reason is asked: its address, its record of holds, if any, and whether the queue's three removals hold it. */
export type HeldReason = Readonly<{ url: string; hold: Hold | undefined; isRemoved: boolean }>;

/** The reason label of each held pull request that has one, by its address. */
export type Reasons = ReadonlyMap<string, ReasonLabel>;
