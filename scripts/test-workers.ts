/**
 * module: how many test workers `check:changed` may start inside the memory its command may use (HEY-416)
 *
 * rstest's own process takes 1 to 2 GB while the tests run, and a heavy test file's worker 0.8 to 1.5 GB, though few files are heavy. The toolchain starts half the cores, 8 on the agents host, which passed both 4 GiB and 5.7 GiB.
 */
import { readFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { join } from "node:path";
import type { ReadText } from "./test-workers.types.ts";

const GIB = 1024 ** 3;
/** What the run takes besides its workers. */
const RUNNER_BYTES = 2 * GIB;
const HEAVY_WORKER_BYTES = 0.9 * GIB;

const readIfThere: ReadText = (path) => {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return null;
  }
};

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

/**
 * The smallest `memory.max` of this process's control group and the groups it is in, or null when none sets one or there are no control groups.
 * @param read reads a file, or null when it cannot
 * @param mount where the control groups are mounted
 * @returns the bytes
 */
export function memoryLimit(read: ReadText = readIfThere, mount = "/sys/fs/cgroup"): number | null {
  const group = /^0::(.*)$/m.exec(read("/proc/self/cgroup") ?? "")?.[1];
  if (group === undefined) return null;
  const names = group.split("/").filter(Boolean);
  const groups = names.map((_, depth) => join(mount, ...names.slice(0, depth + 1), "memory.max"));
  const limits = groups.map((file) => Number(read(file) ?? "max")).filter(Number.isFinite);
  return limits.length === 0 ? null : Math.min(...limits);
}
