/** One mount's read: the device readings so far, and the probes it runs. */
export type MountRead = MountProbes & { mount: string; byDevice: Map<number, FilesystemReading>; };

/** Which measure a low filesystem is short of: free bytes or free inodes. */
export type Resource = "bytes" | "inodes";

/** What one filesystem reported. `inodesTotal` is `null` for a filesystem with NO inode limit. */
export type FilesystemReading = { mounts: string[], bytesFree: number, bytesTotal: number, inodesFree: number, inodesTotal: number | null };

/** A filesystem that is short of bytes or inodes, with the measure and the fraction left. */
export type LowFinding = { mounts: string[], resource: Resource, free: number, total: number, fraction: number };

/** The probes a mount read is made with: the file system call and the device lookup. */
export type MountProbes = {
  statfs: (path: string) => { bsize: number; blocks: number; bavail: number; files: number; ffree: number; };
  deviceOf: (path: string) => number;
};

/** A mount that could not be read, with the reason. */
export type UnreadableMount = { mount: string; reason: string; };

/** The low filesystems found, and the mounts that could not be read. */
export type DiskHeadroom = { low: LowFinding[]; unreadable: UnreadableMount[]; };

/** The readings of the filesystems, and the mounts that could not be read. */
export type FilesystemReadings = { readings: FilesystemReading[]; unreadable: UnreadableMount[]; };

/** One measure of a filesystem: the resource, the free amount, and the total when it has one. */
export type LowMeasure = { resource: Resource; free: number; total: number | null };

/** The mounts to read, when they are not the watched ones. */
export type MountsOption = { mounts?: readonly string[]; };
