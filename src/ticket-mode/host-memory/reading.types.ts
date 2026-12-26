/** The host's memory and swap, in bytes. */
export type HostMemory = Readonly<{ totalBytes: number; availableBytes: number; swapTotalBytes: number; swapFreeBytes: number }>;

/** The runs' cgroup directory once systemd has named it, or null until then. */
export type SliceDirectoryHolder = { sliceDirectory: string | null };

/** What a reading reads through. `sliceDir` is null when the runs' slice has no directory. */
export type MemorySeams = Readonly<{
  meminfo: () => Promise<string>;
  sliceDir: () => Promise<string | null>;
  list: (path: string) => Promise<readonly string[]>;
  read: (path: string) => Promise<string>;
}>;
