import type { PoolDependencies } from "../pool/pool-seams.types.ts";

/** What a test runs while it reads stderr. */
export type Act = () => unknown;

/** A board's `tickets` settings and the deps laid over its pool. */
export type Case = readonly [Record<string, unknown>, Partial<PoolDependencies>];
