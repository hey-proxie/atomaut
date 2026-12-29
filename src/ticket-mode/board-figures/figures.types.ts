// @ts-check
import type { Sample } from "../failure-alerts/remote-write.types.ts";
import type { HostView } from "../host-pressure/admission.types.ts";
import type { HostSample } from "../host-pressure/sample.types.ts";
import type { Ledger, WaitingAsk } from "../jobserver/index.types.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import type { HoldReason } from "./figures.ts";

/** What the figures are read from: the board's queue and what it knows of this moment, all held by the board already. */
export type FigureReads = Readonly<{ queue: Queue; now: number; load: number; cores: number; reviewing: number; isStartShut: boolean; host: HostView | undefined; waits: readonly WaitingAsk[]; earlier: SentNames }>;

/** The values of `name` that the last send that got through left above 0, by the figure's name. */
export type SentNames = ReadonlyMap<string, readonly string[]>;

/** What the figures of cores, memory and waits are read from: `teams` are the ticket key prefixes on the queue, in lower case. */
export type BudgetReads = Pick<FigureReads, "host" | "waits" | "earlier"> & Readonly<{ teams: ReadonlySet<string> }>;

/** One lease's or ask's share of a figure that has a `name`. */
export type Named = Readonly<{ name: string; value: number }>;

/** A figure with a `name`: what it is put together from, and how two of one name are put together. A name still `held` is owed no 0 when it has no value. */
export type NamedFigure = Readonly<{ name: string; values: readonly Named[]; add: (one: number, other: number) => number; held?: ReadonlySet<string> }>;

/** How many tickets wait on another ticket, and how many on something outside the board. */
export type TicketWaitCounts = Readonly<{ onTickets: number; outside: number }>;

/** A run that waits, as a test makes it: its ticket's key, what it declared it waits on, and what its entry changes. */
export type WaitingRunArguments = [key: string, waits?: unknown[], over?: Partial<Entry>];

/** A case of the bottleneck: the queue's `entries` and changes, the reads' changes, and the `code` named. */
export type BottleneckCase = Readonly<{ name: string; code: number; entries?: Entry[]; queue?: Partial<Queue>; reads?: Partial<FigureReads> }>;

/** A queued ticket and the one reason that holds it. */
export type QueuedHold = Readonly<{ entry: Entry; reason: HoldReason }>;

/** How a figure of one host is made. */
export type MakeSample = (name: string, value: number, labels?: Readonly<Record<string, string>>) => Sample;

/** What the next pass would do with the free slots: the tickets it starts, and whether it leaves none free. */
export type NextPass = Readonly<{ starting: ReadonlySet<string>; isFull: boolean }>;

/** A case of the hold reasons: the ticket's `over`, the queue's and the reads' changes, and the one reason it is counted under. */
export type HoldCase = Readonly<{ name: string; reason: HoldReason; over?: Partial<Entry>; queue?: Partial<Queue>; reads?: Partial<FigureReads> }>;

/** What the figures of the cores are worked out from: the host as `read`, its `ledger`, and the cores `held` by live runs. */
export type CoreReads = Readonly<{ read: HostSample; ledger: Ledger; held: number }>;

/** What the leases of one name use, left out when that cannot be seen. */
export type LeaseUse = Readonly<{ name: string; value: number | undefined }>;
