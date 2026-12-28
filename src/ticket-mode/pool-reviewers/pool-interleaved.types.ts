import type { PoolContext } from "../pool/pool-context.types.ts";

/** What arrives while the verdict search is awaited. */
export type During = (context: PoolContext) => void;
