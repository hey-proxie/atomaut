import type { SweepRun } from "./index.types.ts";

/** What one run did to the shared compile cache under the tmp root, and why each failure failed. */
export type CompileCacheCount = { dryRun: boolean; read: number; removed: number; failed: { path: string; reason: string }[] };

/** One run's pass over the compile cache, and what it has counted so far. */
export type CompileCachePass = { run: SweepRun; count: CompileCacheCount };

/** A path of the compile cache, and the count its failure is added to. */
export type CompileCacheAt = { path: string; count: CompileCacheCount };

/** One step on a path of the compile cache. */
export type CompileCacheAct<Result> = () => Result;
