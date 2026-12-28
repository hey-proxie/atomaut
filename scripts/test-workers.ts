/**
 * module: how many test workers `check:changed` may start inside the memory its command may use (HEY-416)
 *
 * rstest's own process takes 1 to 2 GB while the tests run, and a heavy test file's worker 0.8 to 1.5 GB, though few files are heavy. The toolchain starts half the cores, 8 on the agents host, which passed both 4 GiB and 5.7 GiB.
 */
import { availableParallelism } from "node:os";

import { JOBS_ENV } from "../src/ticket-mode/jobserver/budget-arguments.ts";
import { memoryLimit } from "./memory-limit.ts";

const GIB = 1024 ** 3;
/** What the run takes besides its workers. */
const RUNNER_BYTES = 2 * GIB;
const HEAVY_WORKER_BYTES = 0.9 * GIB;

/**
 * The rstest arguments that hold the workers to what fits under `limit`: none when nothing limits this command, or when the toolchain's own count fits. Under `atomaut budget run`, they are half the jobs of its share, which is
 * the toolchain's rule for a machine's cores, and fewer where memory holds fewer: rstest starts after lint and typecheck, when the quota of a run that started wide already shows its cores and not its workers (HEY-528).
 * @param limit the bytes the command may use, or null for no limit
 * @param cores the cores of the machine, half of which the toolchain starts off CI
 * @param jobs the jobs `atomaut budget run` told its command to start, or null outside one
 * @returns the arguments
 */
export function workerArguments(limit: number | null = memoryLimit(), cores = availableParallelism(), jobs: string | null = process.env[JOBS_ENV] ?? null): string[] {
  const budgeted = budgetWorkers(limit, jobs);
  if (budgeted !== null) return [`--pool.maxWorkers=${budgeted}`];
  const fits = workersThatFit(limit);
  return fits < Math.floor(cores / 2) ? [`--pool.maxWorkers=${fits}`] : [];
}

/**
 * The workers a run under `atomaut budget run` starts, or null outside one: what both rstest configs set, since a run that waited for its slot would otherwise size its pool from a quota that has narrowed (HEY-546).
 * @param limit the bytes the command may use, or null for no limit
 * @param jobs the jobs `atomaut budget run` told its command to start, or null outside one
 */
export function budgetWorkers(limit: number | null = memoryLimit(), jobs: string | null = process.env[JOBS_ENV] ?? null): number | null {
  if (jobs === null) return null;
  const half = Math.floor(Number(jobs) / 2);
  return Math.min(workersThatFit(limit), Math.max(1, half));
}

/** The workers that fit under `limit` beside the runner, at least one; no bound with no limit. PURE. */
const workersThatFit = (limit: number | null): number => (limit === null ? Infinity : Math.max(1, Math.floor((limit - RUNNER_BYTES) / HEAVY_WORKER_BYTES)));
