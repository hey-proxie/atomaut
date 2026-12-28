import type { PoolContext } from "../pool-context.types.ts";

/** What is run while standard error is captured. */
export type Body = () => Promise<void>;

/** Gives standard error back. */
export type Restore = () => void;

/** A store whose `get` a test replaces. */
export type Writable = { get: PoolContext["store"]["get"] };
