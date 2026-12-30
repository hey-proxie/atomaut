// @ts-check
/** The types of the board's usage: the counters at a look, and the seams they are read through. */
import type { DiskBytes } from "../host-pressure/host-readings/host-disk.types.ts";

/** The counters at `at`, each since its own start: the board's service and the whole host's disks, the bytes the board's threads wrote, and the CPU time of the board's service and of the host, in µs. */
export type Usage = Readonly<{
  at: number;
  disk: Readonly<{ board: DiskBytes; host: DiskBytes }> | null;
  threadsWritten: number | null;
  cpu: Readonly<{ boardUsec: number; hostUsec: number }> | null;
}>;

/** What the counters are read through: a directory's names, a file's text, whether a path is there, the board's pid and a clock that never steps back. */
export type UsageSeams = Readonly<{
  list: (directory: string) => Promise<readonly string[]>;
  read: (path: string) => Promise<string>;
  exists: (path: string) => Promise<boolean>;
  pid: number;
  now: () => number;
}>;
