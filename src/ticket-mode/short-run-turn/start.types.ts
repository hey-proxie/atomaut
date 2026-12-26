import type { fitGate } from "../host-pressure/pool-fit.ts";
import type { Wait } from "../host-pressure/pool-fit.types.ts";
import type { PoolContext } from "../pool/pool-context.ts";
import type { Entry, WriterRun } from "../queue/queue-entries-and-outcomes.ts";
import type { ShortRunTurn } from "./turn.types.ts";

/** How the pool opens a publish run and a new-ticket or check run, each recorded as starting before its call returns, and how it asks the host's preflight. */
export type Starters = Readonly<{ publish: (context: PoolContext) => Promise<void>; writer: (context: PoolContext, run: WriterRun) => Promise<void>; preflight: (context: PoolContext) => Promise<string | null> }>;

/** What the preflight answered: why it holds every start, or null when it passed. */
export type PreflightAnswer = Readonly<{ hold: string | null }>;

/**
 * What the due short runs leave the ticket pass: the publish, new-ticket and check runs `opening`, the deciding rounds it opens with its own runs, why the rounds that do not fit the host do not, and what the preflight
 * answered when it was asked for them (undefined when it was not).
 */
export type DueShortRuns = Readonly<{ opening: readonly Promise<void>[]; deciders: readonly Entry[]; unfit: ReadonlyMap<string, Wait>; preflight: PreflightAnswer | undefined }>;

/** One offering of the free slots to the due short runs: what it is asked with, and what it has taken so far. */
export type Offering = Readonly<{ ctx: PoolContext; at: number; starters: Starters; preflight: PreflightAnswer | undefined; gate: ReturnType<typeof fitGate>; opening: Promise<void>[]; deciders: Entry[] }>;

/** The offering of what the ticket runs left: what it is asked with, the runs it is opening, and the not-due run it has started. */
export type Leftover = Readonly<{ ctx: PoolContext; at: number; starters: Starters; opening: Promise<void>[]; notDue: ShortRunTurn[] }>;
