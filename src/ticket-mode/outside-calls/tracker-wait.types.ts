import type { AsyncLocalStorage } from "node:async_hooks";

import type { Waits } from "./tracker-wait.ts";

/** The async scope the timed work runs in, made on first use. */
export type WaitsScopeHolder = { scope?: AsyncLocalStorage<Waits> };

/** How long a piece of work took, how much of it was the board's own time, and the wait on the tracker that is the rest, in ms. */
export type Timing = Readonly<{ ms: number; ownMs: number; waitedMs: number }>;

/** The clock and the timer, which a test drives. `every` calls `run` every `ms` and answers how to stop it. */
export type WaitSeams = Readonly<{ now?: () => number; schedule?: (run: () => void, ms: number) => () => void }>;

/** Stops the timer that looks at the loop while a call is out. */
export type TimerStop = () => void;

/** Ends one call to the tracker that was noted as out. */
export type CallEnd = () => void;

/** The work that is timed: it may await tracker calls, and answers nothing the timing needs. */
export type TimedWork = () => Promise<unknown>;

/** Runs one tick of the timer that looks at the loop while a call is out. */
export type TimerRun = () => void;
