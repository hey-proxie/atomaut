/**
 * module: how many test workers `check:changed` may start inside the memory its command may use (HEY-416)
 *
 * rstest's own process takes 1 to 2 GB while the tests run, and a heavy test file's worker 0.8 to 1.5 GB, though few files are heavy. The toolchain starts half the cores, 8 on the agents host, which passed both 4 GiB and 5.7 GiB.
 */
import { availableParallelism } from "node:os";
import { memoryLimit } from "./memory-limit.ts";

const GIB = 1024 ** 3;
/** What the run takes besides its workers. */
const RUNNER_BYTES = 2 * GIB;
const HEAVY_WORKER_BYTES = 0.9 * GIB;

/**
 * The rstest arguments that hold the workers to what fits under `limit`: none when nothing limits this command, or when the toolchain's own count fits.
 * @param limit the bytes the command may use, or null for no limit
 * @param cores the cores of the machine, half of which the toolchain starts off CI
 * @returns the arguments
 */
export function workerArguments(limit: number | null = memoryLimit(), cores = availableParallelism()): string[] {
  if (limit === null) return [];
  const fits = Math.max(1, Math.floor((limit - RUNNER_BYTES) / HEAVY_WORKER_BYTES));
  return fits < Math.floor(cores / 2) ? [`--pool.maxWorkers=${fits}`] : [];
}
