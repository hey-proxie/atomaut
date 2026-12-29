/** The shapes of `give-way.ts` and `give-way-board.ts`. */
import type { JobserverClient } from "../ticket-mode/jobserver/index.types.ts";
import type { Clock, OnSettled, Run, Say } from "./index.types.ts";
import type { RunClock } from "./run-clock.types.ts";

/** A run that waits for what a check holds: `key` tells it from every other, and `name` is what is said of it. */
export type Waits = Readonly<{ key: string; name: string }>;

export type WhoWaits = () => Promise<readonly Waits[]>;

/** The suite slot of a check: `isHeld` says it is the check's own to give up, not one of a process above. */
export type Slot = Readonly<{ isHeld: boolean; release: () => Promise<void>; take: (stop: AbortSignal) => Promise<void> }>;

/** The lease a check runs under: `isShared` says that something else computes under it, which keeps it from being given up; `park` says whether the board parked it, `resume` books it again, and `drop` closes the connection, which books one still parked. */
export type ParkableLease = Readonly<{ isShared: () => boolean; park: () => Promise<boolean>; resume: (stop: AbortSignal) => Promise<void>; drop: () => void }>;

export type Pause = (ms: number, stop: AbortSignal) => Promise<void>;

export type GiveWaySetup = Readonly<{
  waiting: WhoWaits;
  slot: Slot;
  /** Null outside a `budget run`. */
  lease: ParkableLease | null;
  /** Ask the lease down to few cores, so that booking it again keeps few for it. */
  shrink: () => Promise<void>;
  clock: RunClock;
  /** Ends the trials: by a signal, or by the run's time. */
  stop: AbortSignal;
  say: Say;
  /** How far the trials are, as `12 of 60`. */
  done: () => string;
  now?: Clock;
  pause?: Pause;
}>;

/** How often a check gave way, and for how long in all. */
export type GaveWay = Readonly<{ times: number; ms: number }>;

export type Gate = Readonly<{
  /** `run`, held back while somebody waits for what the check holds. */
  around: (run: Run) => Run;
  gaveWay: () => GaveWay;
}>;

export type Connect = () => Promise<JobserverClient>;

/** What is looked at for those who wait: the slot folder where the slot is the check's own, and the board where the check has a lease. */
export type Watching = Readonly<{ slotFolder: string | null; connect: Connect | null; now?: Clock }>;

/** Told that no run is under way any more. */
export type RunsEnded = () => void;

/** What counts the faults as they settle, and says how far the trials are. */
export type Tally = Readonly<{ counted: OnSettled; done: () => string }>;

/** Whether what a test waits for has come. */
export type Condition = () => boolean;

/** A step of a handover, and the look made while it waits. */
export type HandoverPart = "release" | "shrink" | "park" | "look" | "resume" | "take";

/** A check of a test whose slot, lease and time are made up: whether it has a `slot` of its own and a `lease`, which the board `parks`; whether a waiter `stays`, how long `resume` takes, and what is told of each part as it starts. */
export type MadeUpCheck = Readonly<{ slot?: boolean; lease?: boolean; parks?: boolean; stays?: boolean; isShared?: boolean; backMs?: number; during?: (part: HandoverPart) => void }>;

/** A board of a test: its first connection is `lost` during `resume`, and it `isAway` after that one. */
export type MadeUpBoard = Readonly<{ lost?: boolean; isAway?: boolean }>;

/** A lease of a test of `jobs` cores that can use `most` (0 for none named), or a fixed one when `isFixed`. */
export type MadeUpCores = Readonly<{ jobs?: number; most?: number; isFixed?: boolean }>;
