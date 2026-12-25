import type { LeastOf } from "./reservation.types.ts";

/** What of an ask words its wait. `detached` is an `acquire`, which has no `--elastic`. `memoryJobs` is how many of its jobs the free memory holds now: an ask with no `--min-jobs` is granted on those (HEY-246). */
export type QueuedAsk = LeastOf & Readonly<{ detached?: boolean; memoryJobs?: number }>;

/** The fewest jobs an ask starts with when it is made (`need`), the fewest it ever will (`leastEver`), what can start now (`free`), and what could once every lease had ended (`capacity`); `byMemory` says memory cut `need`. */
export type Figures = Readonly<{ need: number; leastEver: number; free: number; capacity: number; byMemory: boolean }>;

/** What a test says of a look at the queue: its runs, the cores a lease takes, and whether services run. */
export type LookOptions = Readonly<{ runs: number; leased?: number; services?: boolean }>;
