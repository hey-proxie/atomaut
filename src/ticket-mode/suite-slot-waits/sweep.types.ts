import type { Holder, Waiting } from "../../suite-slots/suite-slot-record.types.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";

/** What the sweep reads: who waits and who holds, from the slot directory (a test gives its own). */
export type SlotReads = Readonly<{ waiters: () => readonly Waiting[]; holders: () => readonly Holder[] }>;

/** Where a holder's run stands on the board. A run that is not on the board is `finished`: no run of it is at work. */
export type HolderState = "running" | "finished" | "parked";

/** What the signals are made of: who waits, who holds, the board's runs and the time. */
export type SlotWaits = Readonly<{ waiters: readonly Waiting[]; holders: readonly Holder[]; entries: readonly Entry[]; now: number }>;

/** A run that holds slots: its ticket (null for a person's shell), its process, its slots and what it runs. */
export type HoldingRun = Readonly<{ ticket: string | null; pid: number | null; slots: readonly number[]; command: string }>;

/** What the signal of one holding run is made of: the waiters over the limit, the board's runs, the time and when the oldest wait began. */
export type Reading = Readonly<{ long: readonly Waiting[]; entries: readonly Entry[]; now: number; since: number }>;
