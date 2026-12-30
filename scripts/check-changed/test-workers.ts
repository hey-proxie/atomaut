/**
 * module: how many test workers `check:changed` may start inside the memory its command may use (HEY-416)
 *
 * rstest's own process takes 1 to 2 GB while the tests run, and a heavy test file's worker 0.8 to 1.5 GB, though few files are heavy. The toolchain starts half the cores, 8 on the agents host, which passed both 4 GiB and 5.7 GiB.
 */
import { availableParallelism } from "node:os";

import { CORES_ENV, JOBS_ENV, WIDE_LEAST_WORKERS } from "../../src/ticket-mode/jobserver/budget-arguments.ts";
import { memoryLimit } from "../lint/memory-limit.ts";
import type { Told } from "./test-workers.types.ts";

const GIB = 1024 ** 3;
/** What the run takes besides its workers. */
const RUNNER_BYTES = 2 * GIB;
const HEAVY_WORKER_BYTES = 0.9 * GIB;

/**
 * The rstest arguments that hold the workers to what fits under `limit`: none when nothing limits this command, or when the toolchain's own count fits. Under `atomaut budget run`, they are half the jobs of its share, which is
 * the toolchain's rule for a machine's cores, and fewer where memory holds fewer, but never under a wide run's fewest ({@link budgetWorkers}): rstest starts after lint and typecheck, when the quota of a run that started wide already shows its cores and not its workers (HEY-528).
 * @param limit the bytes the command may use, or null for no limit
 * @param cores the cores of the machine, half of which the toolchain starts off CI
 * @param run what `atomaut budget run` told its command, read from the environment when not said
 * @returns the arguments
 */
export function workerArguments(limit: number | null = memoryLimit(), cores = availableParallelism(), run: Told = budgetRun()): string[] {
  const budgeted = budgetWorkers(limit, run);
  if (budgeted !== null) return [`--pool.maxWorkers=${budgeted}`];
  const fits = workersThatFit(limit);
  return fits < Math.floor(cores / 2) ? [`--pool.maxWorkers=${fits}`] : [];
}

/**
 * The workers a run under `atomaut budget run` starts, or null outside one: what both rstest configs set, since a run that waited for its slot would otherwise size its pool from a quota that has narrowed (HEY-546).
 * @param limit the bytes the command may use, or null for no limit
 * @param run what that run told its command, read from the environment when not said: its `jobs`, and for a wide one the cores it `held`
 */
export function budgetWorkers(limit: number | null = memoryLimit(), run: Told = budgetRun()): number | null {
  const { jobs, held } = run;
  if (jobs === null) return null;
  const half = Math.floor(Number(jobs) / 2);
  return Math.max(leastWorkers(Number(jobs), held), Math.min(workersThatFit(limit), Math.max(1, half)));
}

/**
 * The fewest workers of a run of `jobs`: for a wide one, which is told the cores it has `held` beside them, {@link WIDE_LEAST_WORKERS} or its jobs when they are fewer, whatever its memory holds of heavy ones, since its
 * pool is fixed for the whole run while its cores are not, and the board booked those workers (HEY-552). PURE.
 */
const leastWorkers = (jobs: number, held: string | null): number => (held === null ? 1 : Math.min(jobs, WIDE_LEAST_WORKERS));

/** What the `atomaut budget run` this process is in told its command. */
const budgetRun = (): Told => ({ jobs: process.env[JOBS_ENV] ?? null, held: process.env[CORES_ENV] ?? null });

/** The workers that fit under `limit` beside the runner, at least one; no bound with no limit. PURE. */
const workersThatFit = (limit: number | null): number => (limit === null ? Infinity : Math.max(1, Math.floor((limit - RUNNER_BYTES) / HEAVY_WORKER_BYTES)));
