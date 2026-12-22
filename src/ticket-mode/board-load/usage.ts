/**
 * module: what the board has moved on the disk and used of the CPU, beside the host's totals (HEY-274) -- counters read from `/proc` and `/sys`, each null where it cannot be read, as on macOS
 *
 * TWO FIGURES OF THE BOARD'S WRITES. The service's is the sum of `/proc/<pid>/io` over the processes in its cgroup, so a program the board runs, such as a reviewer's checkout, counts while it writes: when it ends its count passes to the board's
 * process, and the sum stays. Read from the board's process alone, all it wrote in ten minutes would count in the second it ended. The sum over the board's threads leaves those programs out, so it is what the board itself writes: its saves and
 * its small state files. The cgroup has no `io.stat` on a host whose user manager is not given the io controller.
 *
 * THE DISK'S TOTAL COUNTS WHOLE PHYSICAL DISKS ALONE: a partition, an encrypted volume or a loop device counts the same bytes a second time.
 */
import { access, readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { ioBytesOf } from "../host-pressure/run-processes.ts";

/** Bytes read from and written to the disk. */
export type DiskBytes = Readonly<{ read: number; written: number }>;

/** The counters at `at`, each since its own start: the board's service and the whole host's disks, the bytes the board's threads wrote, and the CPU time of the board's service and of the host, in µs. */
export type Usage = Readonly<{
  at: number;
  disk: Readonly<{ board: DiskBytes; host: DiskBytes }> | null;
  threadsWritten: number | null;
  cpu: Readonly<{ boardUsec: number; hostUsec: number }> | null;
}>;

/** What the counters are read through: a directory's names, a file's text, whether a path is there, the board's pid and a clock that never steps back. */
export type UsageSeams = Readonly<{
  list: (dir: string) => Promise<readonly string[]>;
  read: (path: string) => Promise<string>;
  exists: (path: string) => Promise<boolean>;
  pid: number;
  now: () => number;
}>;

/** This machine's reads. */
export const liveUsageSeams = (): UsageSeams => ({
  list: (dir) => readdir(dir),
  read: (path) => readFile(path, "utf8"),
  exists: (path) => access(path).then(() => true, () => false),
  pid: process.pid,
  now: () => performance.now(),
});

/** `/proc/diskstats` counts sectors of this many bytes, whatever the disk's own are. */
const SECTOR_BYTES = 512;

/** The kernel shows CPU time in `/proc/stat` in ticks of 10 ms. */
const USEC_PER_TICK = 10_000;

/**
 * The counters as they are now. Never rejects: what cannot be read is null.
 *
 * @param seams what is read through
 */
export async function readUsage(seams: UsageSeams): Promise<Usage> {
  const [disk, threadsWritten, cpu] = await Promise.all([diskOf(seams), threadsWrittenOf(seams), cpuOf(seams)].map((reading) => reading.catch(() => null))) as [Usage["disk"], number | null, Usage["cpu"]];
  return { at: seams.now(), disk, threadsWritten, cpu };
}

async function diskOf(seams: UsageSeams): Promise<Usage["disk"]> {
  const cgroup = await serviceCgroup(seams);
  if (cgroup === null) return null;
  const [board, stats, disks] = await Promise.all([serviceBytes(seams, cgroup), seams.read("/proc/diskstats"), physicalDisks(seams)]);
  return disks.length === 0 ? null : { board, host: diskTotals(stats, disks) };
}

/** The cgroup directory of the board's service, as `seams` read it, or null for a board that is not run as its service: its cgroup then holds other programs. */
async function serviceCgroup(seams: UsageSeams): Promise<string | null> {
  const cgroup = /^0::(\/.*-instance\.service)$/m.exec(await seams.read(`/proc/${seams.pid}/cgroup`))?.[1];
  return cgroup === undefined ? null : join("/sys/fs/cgroup", cgroup);
}

/** What the processes in `cgroup` have read and written, as `seams` read it. One that ends while it is read is left out. */
async function serviceBytes(seams: UsageSeams, cgroup: string): Promise<DiskBytes> {
  const pids = (await seams.read(join(cgroup, "cgroup.procs"))).split("\n").filter((pid) => pid !== "");
  const each = await Promise.all(pids.map(async (pid) => ioBytesOf(await seams.read(`/proc/${pid}/io`).catch(() => ""))));
  return each.filter((bytes) => bytes !== null).reduce((sum, { read, written }) => ({ read: sum.read + read, written: sum.written + written }), { read: 0, written: 0 });
}

/** The names of the host's physical disks, as `seams` read them: the block devices that a device is behind. */
async function physicalDisks(seams: UsageSeams): Promise<string[]> {
  const names = await seams.list("/sys/block");
  const physical = await Promise.all(names.map((name) => seams.exists(join("/sys/block", name, "device"))));
  return names.filter((_, place) => physical[place]);
}

/**
 * What `disks` have read and written in all, from the text of `/proc/diskstats`. PURE.
 *
 * @param stats the file's text: a line for each device, with its name third, the sectors read sixth and those written tenth
 * @param disks the names of the disks to count
 */
export function diskTotals(stats: string, disks: readonly string[]): DiskBytes {
  const rows = stats.split("\n").map((line) => line.trim().split(/\s+/)).filter(([, , name]) => name !== undefined && disks.includes(name));
  const total = (column: number): number => rows.reduce((sum, row) => sum + Number(row[column]) * SECTOR_BYTES, 0);
  return { read: total(5), written: total(9) };
}

/** What the board's threads have written, as `seams` read it. A thread that ends while it is read is left out. */
async function threadsWrittenOf(seams: UsageSeams): Promise<number | null> {
  const tasks = `/proc/${seams.pid}/task`;
  const threads = await seams.list(tasks);
  const written = await Promise.all(threads.map(async (thread) => ioBytesOf(await seams.read(join(tasks, thread, "io")).catch(() => ""))?.written));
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
  const [user, nice, system, , , irq, softirq] = fields as [number, number, number, number, number, number, number];
  return (user + nice + system + irq + softirq) * USEC_PER_TICK;
}
