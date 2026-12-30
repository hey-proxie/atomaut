import type { DiskBytes } from "../host-readings/host-disk.types.ts";
import type { RunProcess } from "../host-readings/run-processes.types.ts";
import type { HostSample } from "../sample.types.ts";
import type { SetAside } from "../state.types.ts";
import type { Hold } from "./hold.ts";
import type { ProcessIdentity } from "./hold.types.ts";

/** What a look shows: `over` in place of a disk that is full of stalls, and what of it is `setAside`. */
export type Seen = Readonly<{ over?: Partial<HostSample>; setAside?: readonly SetAside[] }>;

/** What the notice reads and does. */
export type NoticeSeams = Readonly<{
  processes: (scopes: readonly string[]) => Promise<readonly RunProcess[]>;
  startOf: (pid: number) => Promise<number | null>;
  endedChildren: (pid: number) => Promise<readonly ProcessIdentity[]>;
  hostDisk: () => Promise<DiskBytes | null>;
  frozen: () => readonly string[];
  tell: (unit: string, text: string) => void;
  /** The read notice told the run of `unit` that it stalls the disk, which `retro` counts (HEY-440). */
  noticed?: (unit: string) => void;
  log: (line: string) => void;
}>;

/** When the notice is due, and the marks of a pressed disk. */
export type NoticeOptions = Readonly<{ noticeAfterMs: number; ioFullAtLeast: number; quietLooks: number }>;

/** What one stretch keeps: the tallies of what was read since its last baseline, what the disks had moved then (null when unread), and the runs told in it. */
export type Stretch = { hold: Hold; disk: number | null; quiet: number; readonly told: Set<string> };

/** A run found to stall the disk: its unit, what it read, the command that read it (null when no one command that runs and may be stopped did), the disks' traffic and the time. */
export type Finding = Readonly<{ unit: string; read: number; command: RunProcess | null; diskMoved: number; elapsedMs: number }>;

/** A line the board was told about a run: its unit and the text. */
export type TellEntry = { unit: string; text: string };

/** Adds to the disk's traffic between two looks. */
export type Grow = () => void;

/** What a look of a test takes: a step that grows the disk's traffic before it, and the scopes or pressure it is given. */
export type LookOptions = Readonly<{ grow?: Grow; seen?: Seen }>;
