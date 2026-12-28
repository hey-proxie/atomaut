/**
 * module: the memory a command may use, as its control groups say (HEY-416)
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import type { ReadText } from "./memory-limit.types.ts";

const readIfThere: ReadText = (path) => {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return null;
  }
};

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
