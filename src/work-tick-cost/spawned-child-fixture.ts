/** What the tests that start a real child share: a script that uses CPU, and a temporary folder. */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { DirectoryUse } from "./spawned-child-fixture.types.ts";

export const SRC = fileURLToPath(new URL("..", import.meta.url));

/**
 * A `node -e` script that runs until the CHILD has used `ms` of its own CPU. Looping on `Date.now()` times the wall clock, and a child descheduled on a
 * loaded runner gets less CPU than wall: a 400 ms wall loop read 260 ms of CPU. `process.cpuUsage()` is in microseconds.
 * @param ms the CPU time the child must use, in milliseconds
 */
export const burnCpu = (ms: number): string =>
  `const budget = ${ms * 1000}; while (process.cpuUsage().user + process.cpuUsage().system < budget);`;

/** Gives `use` a temporary folder whose name starts with `prefix`, and removes it afterwards. */
export function withTemporaryDirectory<T>(prefix: string, use: DirectoryUse<T>): T {
  const directory = mkdtempSync(join(tmpdir(), prefix));
  try {
    return use(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}
