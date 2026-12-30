// @ts-check
/**
 * What the host's physical disks have read and written, from `/proc/diskstats` (HEY-274, HEY-326). A leaf: the board's load and the pressure watch both hold a figure of their own against it.
 *
 * THE DISK'S TOTAL COUNTS WHOLE PHYSICAL DISKS ALONE: a partition, an encrypted volume or a loop device counts the same bytes a second time.
 */
import { access, readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

import { attemptAsync } from "../../../lib/attempt.ts";
import type { DiskBytes, DiskSeams } from "./host-disk.types.ts";



/** This machine's reads. */
export const liveDiskSeams = (): DiskSeams => ({
  list: (directory) => readdir(directory),
  read: (path) => readFile(path, "utf8"),
  exists: async (path) => {
    const attempted = await attemptAsync(() => access(path));
    return attempted.ok;
  },
});

/** `/proc/diskstats` counts sectors of this many bytes, whatever the disk's own are. */
const SECTOR_BYTES = 512;

/**
 * What the host's physical disks have read and written since boot, or null when the host shows none. THROWS when the figures cannot be read.
 *
 * @param seams what is read through
 */
export async function hostDiskBytes(seams: DiskSeams): Promise<DiskBytes | null> {
  const [stats, disks] = await Promise.all([seams.read("/proc/diskstats"), physicalDisks(seams)]);
  return disks.length === 0 ? null : diskTotals(stats, disks);
}

/** The names of the host's physical disks, as `seams` read them: the block devices that a device is behind. */
async function physicalDisks(seams: DiskSeams): Promise<string[]> {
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
  const rows = stats.split("\n").map((line) => line.trim().split(/\s+/)).filter((columns) => columns[2] !== undefined && disks.includes(columns[2]));
  const total = (column: number): number => rows.reduce((sum, row) => sum + Number(row[column]) * SECTOR_BYTES, 0);
  return { read: total(5), written: total(9) };
}
