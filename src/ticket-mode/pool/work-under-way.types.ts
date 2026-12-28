import type { PoolContext } from "./pool-context.types.ts";

/** A test's case that starts one piece of work: what it is, the names the register gives it, and how to start it and then end what it holds. */
export type StartCase = Readonly<{ work: string; names: readonly string[]; start: () => Readonly<{ context: PoolContext; end?: () => void }> }>;

/** One piece of work a pool has started and not yet seen end. */
export type WorkRecord = Readonly<{ name: string; work: Promise<unknown> }>;
