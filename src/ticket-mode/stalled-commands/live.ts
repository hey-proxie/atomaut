// @ts-check
/**
 * The guard of the stalled commands (HEY-367) over this machine: `/proc` for the runs' processes and where their output goes, and the suite slots' records.
 */
import { readlink, stat } from "node:fs/promises";
import { join } from "node:path";
import { attemptAsync } from "../../lib/attempt.ts";
import { waitersIn } from "../../suite-slots/suite-slot-record.ts";
import { slotDirectory } from "../../suite-slots/suite-slots-program.ts";
import { liveProcessReads } from "../host-pressure/run-processes.ts";
import type { SliceDirectory } from "./live.types.ts";
import type { FileState, GuardSeams } from "./watch.types.ts";

/** What this machine reads for the guard, with the runs' slice at `sliceDirectory`. */
export function liveGuardReads(sliceDirectory: SliceDirectory): Pick<GuardSeams, "processes" | "links" | "fileState" | "slotWaiters"> {
  return { processes: liveProcessReads(sliceDirectory, { keepRefused: true }).processes, links: linksOf, fileState, slotWaiters: () => waitersIn(slotDirectory()) };
}

/** Where the stdout and stderr of process `pid` lead. A process that ended, or a descriptor that cannot be read, leads nowhere. */
async function linksOf(pid: number): Promise<string[]> {
  const read = await Promise.all(["1", "2"].map((fd) => attemptAsync(() => readlink(join("/proc", String(pid), "fd", fd)))));
  return read.flatMap((link) => (link.ok ? [link.value] : []));
}

/** The size and time of the regular file at `path`, or null for anything else. */
async function fileState(path: string): Promise<FileState | null> {
  const found = await attemptAsync(() => stat(path));
  return found.ok && found.value.isFile() ? { size: found.value.size, mtimeMs: found.value.mtimeMs } : null;
}
