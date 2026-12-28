import type { PoolContext } from "../pool/pool-context.types.ts";
import type { Budget } from "./bounded-removal.ts";

/** What the emptier asks of the machine: a pause that does not keep the process alive, `/proc/pressure/io` (null where there is none), and the clock a batch is timed by. */
export type EmptierSeams = Readonly<{ pause: (ms: number) => Promise<unknown>; pressure: () => Promise<string | null>; now: () => number }>;

/** What the pool remembers of its emptier between passes: the running loop, the entries removed since `since`, and when a line was last said. */
export type EmptierState = { running?: Promise<void>; removed: number; since: number; saidAt?: number };

/** One loop's work: the pool, the base its set-aside folders are under, the seams, and the pool's state of the emptier. */
export type EmptierRun = Readonly<{ context: PoolContext; base: string; seams: EmptierSeams; state: EmptierState }>;

/** One folder a batch works on, with what is left of the batch. */
export type FolderRemoval = Readonly<{ base: string; folder: string; budget: Budget }>;

/** The finished runs in a test's queue, the workspaces its herdr lists, and its clock. */
export type EmptierContextOptions = { endedKeys?: string[]; listed?: string[]; now?: () => number };

/** What a test's seams do at each pause, and the pressure and clock they answer with. */
export type FakeSeamsOptions = { onPause?: (ms: number) => unknown; pressure?: EmptierSeams["pressure"]; now?: () => number };

/** A step a test watches while standard error is taken. */
export type EmptierStep = () => Promise<void>;
