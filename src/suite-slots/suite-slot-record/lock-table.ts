/**
 * What the text of `/proc/locks` says: which files a `flock` is on.
 */
import type { SlotFile } from "../suite-slot-record.types.ts";

/** A `flock` line of `/proc/locks`, with the inode of the locked file captured. */
const FLOCK_LINE = /\bFLOCK\b.*\s([0-9a-f]+):([0-9a-f]+):(\d+)\s/;
/**
 * Whether `line` of `/proc/locks` is a `flock` on the file `stat` gives as `ino` on `device`. PURE.
 */
export function isLockOn(line: string, { dev: device, ino }: SlotFile): boolean {
  const [, major, minor, inode] = FLOCK_LINE.exec(line) ?? [];
  if (inode !== ino.toString()) return false;
  return Number.parseInt(major, 16) === majorOf(device) && Number.parseInt(minor, 16) === minorOf(device);
}

/** The major half of `device`, a Linux device number as `stat` gives it. */
const majorOf = (device: number): number => Math.floor(device / 0x1_00) % 0x10_00;

/** The minor half of `device`. */
const minorOf = (device: number): number => (device % 0x1_00) + (Math.floor(device / 0x10_00_00) * 0x1_00);

/** The inodes that `locks`, the text of `/proc/locks`, shows a `flock` on. PURE. */
export function lockedInodes(locks: string): Set<string | undefined> {
  const lines = locks.split("\n");
  return new Set(lines.map((line) => FLOCK_LINE.exec(line)?.[3]));
}
