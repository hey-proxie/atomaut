import type { Sample } from "../host-pressure/sample.types.ts";
import type { Wanted } from "./index.types.ts";

/** What the kept runs of a command say its next one is to book (HEY-581): the `cores`, the most they `used`, of how many `runs`, and, after a run at its limit, the cores that one had (`limit`). */
export type LearntCores = Readonly<{ cores: number; used: number; runs: number; limit?: number }>;

/** What a lease booked at what its command was seen to use keeps: the cores it would have `had` otherwise, the most `used`, of how many `runs`, and, when its last run was at its limit, the cores that one had (`limit`). */
export type Learnt = Readonly<{ had: number; used: number; runs: number; limit?: number }>;

/** One lease that holds fewer cores than it would have had, as `atomaut budget` says it. */
export type LearntLine = Readonly<{ name: string; unit: string | null; service?: string; jobs: number; learnt: Learnt }>;

/** What an ask is given, before its cores are cut to what was learnt, on the host of `sample`. */
export type SizedOnHost = Readonly<{ wanted: Wanted; sample: Sample }>;
