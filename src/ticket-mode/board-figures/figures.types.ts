// @ts-check
/** The types of the board figures: what they are read from, how a figure is made, and what the next pass starts. */
import type { Sample } from "../failure-alerts/remote-write.types.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import type { HoldReason } from "./figures.ts";

/** What the figures are read from: the board's queue and what it knows of this moment, all held by the board already. */
export type FigureReads = Readonly<{ queue: Queue; now: number; load: number; cores: number; reviewing: number; isStartShut: boolean }>;

/** How a figure of one host is made. */
export type MakeSample = (name: string, value: number, labels?: Readonly<Record<string, string>>) => Sample;

/** What the next pass would do with the free slots: the tickets it starts, and whether it leaves none free. */
export type NextPass = Readonly<{ starting: ReadonlySet<string>; isFull: boolean }>;

/** A case of the hold reasons: the ticket's `over`, the queue's and the reads' changes, and the one reason it is counted under. */
export type HoldCase = Readonly<{ name: string; reason: HoldReason; over?: Partial<Entry>; queue?: Partial<Queue>; reads?: Partial<FigureReads> }>;
