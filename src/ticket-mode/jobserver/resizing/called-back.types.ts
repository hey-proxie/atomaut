import type { Peaks } from "../../host-pressure/resource-use/peaks.types.ts";
import type { Waiter } from "../desk.types.ts";
import type { Lease, Wanted } from "../index.types.ts";
import type { WaitingStart } from "../waiting/waiting-starts.types.ts";
import type { ElasticLease } from "./elastic.types.ts";

/** One that waits for cores a lease could give back: its name for a person (`label`), the cores it needs, and the memory. `isPaidBy` says which leases it takes from, all of them when it is left out. */
export type Caller = Readonly<{ label: string; jobs: number; memoryBytes: number; isPaidBy?: (lease: Lease) => boolean }>;

/** A caller that is counted, with the cores it and those counted before it take together. */
export type Counted = Caller & Readonly<{ upTo: number }>;

/** The most jobs each lease that gives may hold while the `waiting` callers wait, by its id. `waiting` names those that are counted, the first first; both are empty when nothing is called back. `askers` names, for each lease, those that take from it. `rounds` names the rounds among them. */
export type CalledBack = Readonly<{ most: ReadonlyMap<string, number>; waiting: readonly string[]; askers?: ReadonlyMap<string, readonly string[]>; rounds?: readonly string[] }>;

/** The callers counted so far, the cores and memory they take together, and the `most` jobs each giver may hold beside them, by its id. */
export type Claimed = Readonly<{ counted: readonly Counted[]; jobs: number; memoryBytes: number; most: ReadonlyMap<string, number> }>;

/** A lease that gives cores back, as the elastic one it gives as. */
export type GivingLease = ElasticLease;

/** What callers are counted on: the leases that give, the cores free after the reserve (below 0 when the reserve is used up) and the memory free. */
export type CallContext = Readonly<{ givers: readonly GivingLease[]; free: number; spare: number }>;

/** A lease that holds more than it would be given because of a caller: its `name` and holder, the `cores` it gives back, the first `caller` and how many `more` wait. A `wide` lease gives at the next look. */
export type GivingBack = Readonly<{ name: string; unit: string | null; service?: string; cores: number; caller: string; more: number; wide?: true }>;

/** The jobs a lease that gives would be given at its next ask. */
export type NextShare = (lease: ElasticLease) => number;

/** What a test of a made-up lease changes: the fewest jobs it goes down to (`least`, 0 for none), and the lease itself (`over`). */
export type LeaseShape = Readonly<{ least?: number; over?: Partial<Lease> }>;

/** What the callers are read from: the rounds that wait, the asks that do, the time `now`, what each ask is owed, and the learnt `peaks`. */
export type Callers = Readonly<{ rounds: readonly WaitingStart[]; waiters: readonly Waiter[]; now: number; owedTo: (waiter: Waiter) => Wanted; peaks: Peaks; isFilled?: (unit: string | null) => boolean }>;

/** The callers that are counted, and whether they are short of memory (`isShort`). */
export type Beside = Readonly<{ counted: readonly Counted[]; isShort: boolean }>;

/** What is taken from: the `givers`, each above its figure of `floors`, and how many `cores`. */
export type Taking = Readonly<{ givers: readonly GivingLease[]; floors: ReadonlyMap<string, number>; cores: number }>;

/** What the floor of a giver is worked out from: the `callers` that take from it, the `givers` there are, the cores of the `pool`, and whether the callers are short of memory (`isShort`). */
export type Floors = Readonly<{ callers: number; givers: number; pool: number; isShort: boolean }>;
