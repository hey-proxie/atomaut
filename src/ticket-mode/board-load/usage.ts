/**
 * module: what the board has moved on the disk and used of the CPU, beside the host's totals (HEY-274) -- counters read from `/proc` and `/sys`, each null where it cannot be read, as on macOS
 *
 * TWO FIGURES OF THE BOARD'S WRITES. The service's is the sum of `/proc/<pid>/io` over the processes in its cgroup, so a program the board runs, such as a reviewer's checkout, counts while it writes: when it ends its count passes to the board's
 * process, and the sum stays. Read from the board's process alone, all it wrote in ten minutes would count in the second it ended. The sum over the board's threads leaves those programs out, so it is what the board itself writes: its saves and
 * its small state files. The cgroup has no `io.stat` on a host whose user manager is not given the io controller.
 */
import { access, readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

import { hostDiskBytes } from "../host-pressure/host-readings/host-disk.ts";
import type { DiskBytes } from "../host-pressure/host-readings/host-disk.types.ts";
import { ioBytesOf } from "../host-pressure/host-readings/run-processes.ts";
import type { Usage, UsageSeams } from "./usage.types.ts";



/** This machine's reads. */
export const liveUsageSeams = (): UsageSeams => ({
  list: (directory) => readdir(directory),
  read: (path) => readFile(path, "utf8"),
  exists: isThere,
  pid: process.pid,
  now: () => performance.now(),
});

/**
 * Whether `path` is there.
 * @param path the path asked after
 */
async function isThere(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

/** The kernel shows CPU time in `/proc/stat` in ticks of 10 ms. */
const USEC_PER_TICK = 10_000;

/**
 * The counters as they are now. Never rejects: what cannot be read is null.
 *
 * @param seams what is read through
 */
export async function readUsage(seams: UsageSeams): Promise<Usage> {
  const [disk, threadsWritten, cpu] = await Promise.all([orNull(diskOf(seams)), orNull(threadsWrittenOf(seams)), orNull(cpuOf(seams))]);
  return { at: seams.now(), disk, threadsWritten, cpu };
}

/**
 * The reading, or null when it cannot be read.
 * @param reading what is read
 */
async function orNull<T>(reading: Promise<T>): Promise<T | null> {
  try {
    return await reading;
  } catch {
    return null;
  }
}


async function diskOf(seams: UsageSeams): Promise<Usage["disk"]> {
  const cgroup = await serviceCgroup(seams);
  if (cgroup === null) return null;
  const [board, host] = await Promise.all([serviceBytes(seams, cgroup), hostDiskBytes(seams)]);
  return host === null ? null : { board, host };
}

/** The cgroup directory of the board's service, as `seams` read it, or null for a board that is not run as its service: its cgroup then holds other programs. */
async function serviceCgroup(seams: UsageSeams): Promise<string | null> {
  const cgroup = /^0::(\/.*-instance\.service)$/m.exec(await seams.read(`/proc/${seams.pid}/cgroup`))?.[1];
  return cgroup === undefined ? null : join("/sys/fs/cgroup", cgroup);
}

/** What the processes in `cgroup` have read and written, as `seams` read it. One that ends while it is read is left out. */
async function serviceBytes(seams: UsageSeams, cgroup: string): Promise<DiskBytes> {
  const text = await seams.read(join(cgroup, "cgroup.procs"));
  const pids = text.split("\n").filter((pid) => pid !== "");
  return sumBytes(await Promise.all(pids.map(async (pid) => ioBytesOf(await textOrEmpty(seams, `/proc/${pid}/io`)))));
}

/** The text of `path` as `seams` read it, or nothing when it cannot be read. */
async function textOrEmpty(seams: UsageSeams, path: string): Promise<string> {
  try {
    return await seams.read(path);
  } catch {
    return "";
  }
}

/**
 * The bytes of the readings that were read, added up.
 * @param each the readings, null for one that was not read
 */
function sumBytes(each: readonly (DiskBytes | null)[]): DiskBytes {
  const kept = each.filter((bytes): bytes is DiskBytes => bytes !== null);
  let read = 0;
  let written = 0;
  for (const bytes of kept) {
    read += bytes.read;
    written += bytes.written;
  }
  return { read, written };
}

/** What the board's threads have written, as `seams` read it. A thread that ends while it is read is left out. */
async function threadsWrittenOf(seams: UsageSeams): Promise<number | null> {
  const tasks = `/proc/${seams.pid}/task`;
  const threads = await seams.list(tasks);
  const written = await Promise.all(threads.map(async (thread) => ioBytesOf(await textOrEmpty(seams, join(tasks, thread, "io")))?.written));
  const read = written.filter((bytes) => bytes !== undefined);
  return read.length === 0 ? null : read.reduce((sum, bytes) => sum + bytes, 0);
}

/** The CPU time of the board's service and of the host, as `seams` read them. */
async function cpuOf(seams: UsageSeams): Promise<Usage["cpu"]> {
  const cgroup = await serviceCgroup(seams);
  if (cgroup === null) return null;
  const [own, host] = await Promise.all([seams.read(join(cgroup, "cpu.stat")), seams.read("/proc/stat")]);
  const boardUsec = /^usage_usec (\d+)$/m.exec(own)?.[1];
  const hostUsec = busyUsec(host);
  return boardUsec === undefined || hostUsec === null ? null : { boardUsec: Number(boardUsec), hostUsec };
}

/**
 * The CPU time every program and the kernel have used, from the text of `/proc/stat`: user, nice, system, and the two kinds of interrupt. Idle, waiting for the disk and time stolen by another machine are not use. PURE.
 *
 * @param stat the file's text
 */
export function busyUsec(stat: string): number | null {
  const fields = /^cpu +(.+)$/m.exec(stat)?.[1]?.split(" ").map(Number);
  if (fields === undefined || fields.length < 7) return null;
  const [user, nice, system, irq, softirq] = [0, 1, 2, 5, 6].map((index) => fields[index]);
  return (user + nice + system + irq + softirq) * USEC_PER_TICK;
}
