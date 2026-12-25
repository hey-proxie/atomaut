/** One part of the stack whose cost is read: its name, the bytes it has written, and its memory. */
export interface Part {
  name: string;
  /** Bytes this part has written to disk since it started. */
  written: number;
  memory: number;
}

/** What the stack cost over a time: the seconds read, and each part's write rate and memory. */
export interface Load {
  seconds: number;
  parts: { name: string; bytesPerSecond: number; memory: number }[];
}

/** The options of a load report: how many minutes to read, the Compose project, and the pid of Vector. */
export type LoadOptions = { minutes: number; project: string; pid: number };

/** Whether a block device is stacked on others (LVM, RAID), so that its writes are counted under the disks it sits on. */
export type DeviceCheck = (device: string) => boolean;
