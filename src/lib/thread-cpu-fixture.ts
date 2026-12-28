import type { Work } from "./thread-cpu-fixture.types.ts";

/**
 * Test support: the CPU this thread spends on `run`, in ms, which a test bounds in place of the time on the clock (HEY-539). The time other programs hold the core is not counted, so a busy or slow machine does
 * not turn the test red. `run` must be synchronous: what it waits for runs outside the reading.
 */
export function threadCpuMs(run: Work): number {
  const before = process.threadCpuUsage();
  run();
  const { user, system } = process.threadCpuUsage(before);
  return (user + system) / 1000;
}
