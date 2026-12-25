/** Bytes read from and written to the disk. */
export type DiskBytes = Readonly<{ read: number; written: number }>;

/** What the disks are read through: a directory's names, a file's text, and whether a path is there. */
export type DiskSeams = Readonly<{
  list: (directory: string) => Promise<readonly string[]>;
  read: (path: string) => Promise<string>;
  exists: (path: string) => Promise<boolean>;
}>;
