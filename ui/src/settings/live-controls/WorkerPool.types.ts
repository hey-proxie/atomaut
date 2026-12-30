import type { Pool } from "./use-pool.types.ts";

/** The props of a control of the worker pool: the pool it reads and changes. */
export type PoolControlProps = Readonly<{ pool: Pool }>;

/** The props of the pause control: the pool, and whether the workers are paused. */
export type PauseControlProps = Readonly<{ pool: Pool; paused: boolean }>;
