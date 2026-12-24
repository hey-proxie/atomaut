// @ts-check
/**
 * Free bytes and free inodes are judged separately and never combined: a filesystem with no free inodes reads healthy by bytes.
 * A filesystem is low when either resource is, and nothing here averages, sums or takes the better of the two.
 * This file reads and judges only and never decides who is told: the order to `ceo` is built in `work-gate.ts`.
 * It imports only `node:*`, so the gate's import closure does not grow.
 */
import { statfsSync, statSync } from "node:fs";

/**
 * The mounts the org writes to. `/tmp` is a directory on the root filesystem since 2026-09-25 (it was a 16G
 * tmpfs before), so today both name ONE filesystem and it is read once; if `/tmp` is ever a mount of its
 * own again this reads it as its own without a change here.
 */
export const WATCHED_MOUNTS = Object.freeze(["/", "/tmp"]);

/**
 * A resource is LOW below this fraction FREE. It is a FRACTION and not a byte count so that one number serves
 * a 1 TB root disk and a 1M-inode tmpfs alike.
 *
 * WHERE 10% COMES FROM. The outage burned through 1,048,576 inodes. On this host's root filesystem (62.3M
 * inodes, measured 2026-09-25) a 10% floor is 6.2M free inodes, six times what the outage consumed, so a
 * repeat of the same size is announced with room to spare and not at the moment it lands. On bytes it is
 * ~100 GB of the 1 TB disk. It is deliberately not tighter: below 10% a single review clone plus its npm
 * cache (~150M each) is still nowhere near the edge, so a tighter number would only page for a disk that is
 * merely busy. The number is a judgement, and only the SEPARATION of the two resources is taken from the
 * outage.
 */
export const MIN_FREE_FRACTION = 0.10;

export type Resource = "bytes" | "inodes";

/** What one filesystem reported. `inodesTotal` is `null` for a filesystem with NO inode limit. */
export type FilesystemReading = { mounts: string[], bytesFree: number, bytesTotal: number, inodesFree: number, inodesTotal: number | null };

export type LowFinding = { mounts: string[], resource: Resource, free: number, total: number, fraction: number };

/**
 * Every low resource on every watched filesystem, plus the mounts that could not be read.
 * @param io the filesystem reads to make, the real ones by default
 * @param minFraction the free fraction below which a resource is low
 */
export function diskHeadroom(io?: Parameters<typeof readFilesystems>[0], minFraction: number = MIN_FREE_FRACTION): { low: LowFinding[]; unreadable: { mount: string; reason: string; }[]; } {
  const { readings, unreadable } = readFilesystems(io);
  return { low: readings.flatMap((r) => lowResources(r, minFraction)), unreadable };
}

/**
 * The resources of one filesystem that are below `minFraction` free -- each named, none combined.
 *
 * A filesystem REPORTING ZERO TOTAL INODES has no inode limit (some do), and is not one with none free; read
 * naively that is a permanent false alarm, so `inodesTotal: null` is never low. The same goes for zero
 * total bytes. A figure that is not a finite number is unknowable, so it is not low either -- the caller's
 * `unreadable` is where a failed read is said, and a NaN must not page on a comparison JavaScript lets it fail.
 *
 * The comparison is strict: exactly `minFraction` free is not low.
 *
 * @param reading @param {number} [minFraction]
 * @returns
 */
export function lowResources(reading: FilesystemReading, minFraction: number = MIN_FREE_FRACTION): LowFinding[] {
  const found: LowFinding[] = [];
  for (const [resource, free, total] of ([
    ["bytes", reading.bytesFree, reading.bytesTotal],
    ["inodes", reading.inodesFree, reading.inodesTotal]] as [Resource, number, number | null][])) {
    const finding = lowFinding(reading.mounts, { resource, free, total }, minFraction);
    if (finding !== null) found.push(finding);
  }
  return found;
}

function lowFinding(mounts: string[], { resource, free, total }: { resource: Resource; free: number; total: number | null }, minFraction: number): LowFinding | null {
  const isUnreadable = total === null || !Number.isFinite(free) || !Number.isFinite(total) || total <= 0;
  if (isUnreadable) return null;
  const fraction = free / total;
  return fraction < minFraction ? { mounts, resource, free, total, fraction } : null;
}

type MountProbes = {
  statfs: (path: string) => { bsize: number; blocks: number; bavail: number; files: number; ffree: number; };
  deviceOf: (path: string) => number;
};

/**
 * Read every watched mount ONCE PER FILESYSTEM. Two mounts with the same `st_dev` are one filesystem, and
 * reporting it twice would page twice for one fact.
 *
 * A MOUNT THAT CANNOT BE READ IS NOT A MOUNT THAT IS LOW. It goes in `unreadable` with the reason, and the
 * caller says so; it is never folded into either list by omission.
 *
 * @param [io]
 * @param io.mounts the readonly list of string
 * @param io.statfs the function
 * @param io.deviceOf the function
 * @returns
 */
export function readFilesystems({ mounts = WATCHED_MOUNTS, statfs = statfsSync,
  deviceOf = (path) => statSync(path).dev }: Partial<MountProbes> & { mounts?: readonly string[]; } = {}): { readings: FilesystemReading[]; unreadable: { mount: string; reason: string; }[]; } {
  const byDevice: Map<number, FilesystemReading> = new Map();
  const unreadable: { mount: string; reason: string; }[] = [];
  for (const mount of mounts) {
    const reason = mountFailure({ mount, byDevice, statfs, deviceOf });
    if (reason !== null) unreadable.push({ mount, reason });
  }
  return { readings: [...byDevice.values()], unreadable };
}

type MountRead = MountProbes & { mount: string; byDevice: Map<number, FilesystemReading>; };

function mountFailure(read: MountRead): string | null {
  try {
    noteMountReading(read);
    return null;
  } catch (err) {
    return String((err as any)?.message ?? err).split("\n")[0];
  }
}

function noteMountReading({ mount, byDevice, statfs, deviceOf }: MountRead): void {
  const device = deviceOf(mount);
  const known = byDevice.get(device);
  if (known) {
    known.mounts.push(mount);
    return;
  }
  const stats = statfs(mount);
  byDevice.set(device, { mounts: [mount], bytesFree: stats.bavail * stats.bsize, bytesTotal: stats.blocks * stats.bsize,
    inodesFree: stats.ffree, inodesTotal: stats.files === 0 ? null : stats.files });
}
