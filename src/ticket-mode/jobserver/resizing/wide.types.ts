import type { Ask, Wanted } from "../index.types.ts";

/** The jobs a wide lease may have under way now (`share`), and the most it may hold for those who wait (`called`). */
export type NextJobs = Readonly<{ share: number; called: number }>;

/** What a wide ask is granted: the cores it starts on, and the `workers` whose memory it is booked. */
export type WideWanted = Wanted & Readonly<{ workers: number }>;

/** A cut of what an ask is `sized` at to fewer `jobs` cores. */
export type Cut = Readonly<{ sized: Wanted; jobs: number }>;

/** What a wide ask whose memory is a total is sized at: `plain`, what it would be given were it not wide, and the `workers` it would start. */
export type InTotal = Readonly<{ plain: Wanted; workers: number }>;

/** A wide `ask` with the memory `room` that may still be leased, and the `least` workers it is to have. */
export type Sizable = Readonly<{ ask: Ask; room: number; least: number }>;
