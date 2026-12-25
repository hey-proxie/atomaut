/** The host's memory and swap, in bytes. */
export type HostMemory = Readonly<{ totalBytes: number; availableBytes: number; swapTotalBytes: number; swapFreeBytes: number }>;

/** What a reading reads through. `sliceDir` is null when the runs' slice has no directory. */
export type MemorySeams = Readonly<{
  meminfo: () => Promise<string>;
  sliceDir: () => Promise<string | null>;
  list: (path: string) => Promise<readonly string[]>;
  read: (path: string) => Promise<string>;
}>;
