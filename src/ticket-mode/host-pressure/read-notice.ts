// @ts-check
/**
 * The read notice (HEY-326): 20 s into a pressed disk, the board tells the run that reads most what its command is doing and what to do instead. It sends no signal to any process and writes no board signal; `watch.ts` hands it
 * each look, and stopping a command stays that watch's.
 *
 * A STRETCH is the looks at a disk that is pressed (io full at the mark), memory not pressing and the stall not the board's own, whether or not a start waits. It ends after the quiet looks in a row that end a hold. Its first look is
 * a baseline. At the first look at least 20 s after a baseline, the run whose processes read the most since is told, when that is at least half of all the host's physical disks read AND wrote in that time, and at least 1 MB/s, and
 * that look is the next baseline, so a search that starts late in a long stretch is measured on its own 20 s. Held against
 * the disks, not against the other runs, so a host pressed from outside the runs names none; with the disks unread, nobody is named either.
 *
 * TOLD ONCE: a run gets one notice in a stretch, and a command (pid and start time) one in all.
 *
 * AN AGENT THAT WAITS ON A FOREGROUND COMMAND may read the message only when that command ends.
 */
import { gigabytes } from "../jobserver/budget.ts";
import { type Cause, clip, Hold, keyOf, nameOf } from "./hold.ts";
import type { DiskBytes } from "./host-disk.ts";
import type { RunProcess } from "./run-processes.ts";
import type { HostSample, Sample } from "./sample.ts";
import { memoryPressed, type SetAside } from "./state.ts";

/** How long the disk is pressed before the run that reads most is told. */
export const NOTICE_AFTER_MS = 20_000;

/** The least a run reads on average since the last baseline to be told: below it, it is not what stalls the disk. The figure the board's own share has (HEY-274). */
const READ_FLOOR_BYTES_PER_SECOND = 1024 ** 2;

/** The share of all the disks read and wrote that a run's reads need. */
const DISK_SHARE = 0.5;

/** What the notice reads and does. */
export type NoticeSeams = Readonly<{
  processes: (scopes: readonly string[]) => Promise<readonly RunProcess[]>;
  hostDisk: () => Promise<DiskBytes | null>;
  frozen: () => readonly string[];
  tell: (unit: string, text: string) => void;
  log: (line: string) => void;
}>;

/** When the notice is due, and the marks of a pressed disk. */
export type NoticeOptions = Readonly<{ noticeAfterMs: number; ioFullAtLeast: number; quietLooks: number }>;

/** What one stretch keeps: the tallies of what was read since its last baseline, what the disks had moved then (null when unread), and the runs told in it. */
type Stretch = { hold: Hold; disk: number | null; quiet: number; readonly told: Set<string> };

/** A run found to stall the disk: its unit, what it read, the command that read it (null when no one command that runs and may be stopped did), the disks' traffic and the time. */
type Finding = Readonly<{ unit: string; read: number; command: RunProcess | null; diskMoved: number; elapsedMs: number }>;

export class ReadNotice {
  readonly #seams: NoticeSeams;
  readonly #options: NoticeOptions;
  #stretch: Stretch | null = null;
  readonly #toldCommands = new Set<string>();

  /**
   * A notice that acts through `seams`.
   *
   * @param seams what it reads and does
   * @param options when it is due, and the marks of a pressed disk
   */
  constructor(seams: NoticeSeams, options: NoticeOptions) {
    this.#seams = seams;
    this.#options = options;
  }

  /**
   * Take one look at the host, and tell the run that stalls its disk when one is due.
   *
   * @param sample the look at the host
   * @param setAside what of it the board causes itself
   */
  async onSample(sample: Sample, setAside: readonly SetAside[]): Promise<void> {
    if ("unavailable" in sample || !this.#pressed(sample, setAside)) return this.#quietLook();
    const processes = await this.#seams.processes(sample.scopes.map(({ scope }) => scope));
    const stretch = this.#stretch;
    if (stretch === null) {
      this.#stretch = await this.#begin(sample.at, processes, new Set());
      return;
    }
    stretch.quiet = 0;
    stretch.hold.record(processes, 0);
    if (sample.at - stretch.hold.since >= this.#options.noticeAfterMs) await this.#look(stretch, processes, sample.at);
  }

  #pressed(sample: HostSample, setAside: readonly SetAside[]): boolean {
    return !memoryPressed(sample) && !setAside.includes("io") && sample.psi.io.full.avg10 >= this.#options.ioFullAtLeast;
  }

  #quietLook(): void {
    if (this.#stretch === null) return;
    this.#stretch.quiet += 1;
    if (this.#stretch.quiet >= this.#options.quietLooks) this.#stretch = null;
  }

  /** A stretch whose baseline is this look, `at`, with `processes` as they are now and `told` as the runs already told. */
  async #begin(at: number, processes: readonly RunProcess[], told: Set<string>): Promise<Stretch> {
    const hold = new Hold(at, "io", { of: (process) => process.readBytes, reapedIntoParent: true });
    hold.record(processes, 0);
    return { hold, disk: await this.#diskMoved(), quiet: 0, told };
  }

  /** What the host's disks have read and written since boot, or null when that cannot be read. */
  async #diskMoved(): Promise<number | null> {
    const disk = await this.#seams.hostDisk().catch(() => null);
    return disk === null ? null : disk.read + disk.written;
  }

  /** Tell the run that stalls the disk at `now` in `stretch`, going by `processes`, if one does, then take this look as the next baseline, told or not: what was read before it no longer counts. */
  async #look(stretch: Stretch, processes: readonly RunProcess[], now: number): Promise<void> {
    const found = await this.#find(stretch, processes, now);
    if (found !== null) this.#tellOnce(stretch.told, found);
    this.#stretch = await this.#begin(now, processes, stretch.told);
  }

  /** Tell the run of `found`, unless it is among `told` this stretch or its command was ever told of. */
  #tellOnce(told: Set<string>, found: Finding): void {
    if (told.has(found.unit)) return;
    const command = found.command === null ? null : keyOf(found.command);
    if (command !== null && this.#toldCommands.has(command)) return;
    told.add(found.unit);
    if (command !== null) this.#toldCommands.add(command);
    this.#tell(found);
  }

  /** The run of `processes` that stalls the disk in `stretch` at `now`, or null. A frozen run is left out: it waits on the board. */
  async #find(stretch: Stretch, processes: readonly RunProcess[], now: number): Promise<Finding | null> {
    const moved = await this.#diskMoved();
    if (stretch.disk === null || moved === null) return null;
    const frozen = new Set(this.#seams.frozen());
    stretch.hold.nameCause(processes.filter(({ unit }) => !frozen.has(unit)));
    const { cause, since } = stretch.hold;
    const diskMoved = moved - stretch.disk;
    const elapsedMs = now - since;
    if (cause === null || frozen.has(cause.unit) || !stalls(cause.figure, diskMoved, elapsedMs)) return null;
    return { unit: cause.unit, read: cause.figure, command: theReader(cause, processes), diskMoved, elapsedMs };
  }

  #tell(found: Finding): void {
    this.#seams.tell(found.unit, messageOf(found));
    const what = found.command === null ? "processes" : `command \`${shown(found.command)}\` (pid ${found.command.pid})`;
    this.#seams.log(`host pressure: read notice for ${nameOf(found.unit)}: its ${what} stalls the disk: ${figuresOf(found)}`);
  }
}

/** Whether a run that read `read` bytes while the disks moved `diskMoved`, in `elapsedMs`, is what stalls the disk. PURE. */
const stalls = (read: number, diskMoved: number, elapsedMs: number): boolean => read >= diskMoved * DISK_SHARE && read >= (READ_FLOOR_BYTES_PER_SECOND * elapsedMs) / 1_000;

/**
 * The command that did the reading of `cause`, as `processes` show it now, or null. PURE.
 *
 * @param cause the run named: its heaviest `command` is named only when it read at least half of the run's `figure`, so a small one is never blamed for what an ended command or the agent read
 * @param processes the processes that run now
 */
function theReader(cause: Cause, processes: readonly RunProcess[]): RunProcess | null {
  const { command, figure } = cause;
  if (command === null || command.total < figure * DISK_SHARE) return null;
  return processes.find((process) => keyOf(process) === keyOf(command.process)) ?? null;
}

/** The command of `process` on one line with no control character, cut. PURE. */
const shown = (process: RunProcess): string => clip(process.command.replace(/[\s\p{Cc}]+/gu, " "));

/** What `found` read, in how long, and its share of the disk's traffic. PURE. */
const figuresOf = (found: Finding): string => `read ${gigabytes(found.read)} in ${Math.round(found.elapsedMs / 1_000)} s, ${Math.min(100, Math.round((found.read / found.diskMoved) * 100))}% of the disk's traffic`;

/** The one line typed into the pane of the run of `found`. PURE. */
function messageOf(found: Finding): string {
  const { command } = found;
  const what = command === null ? "your run's processes" : `your command \`${shown(command)}\` (pid ${command.pid})`;
  return `The board sees ${what} stalling the host's disk: ${figuresOf(found)}, and other runs wait on the disk. If this is a search, stop it and search inside your own worktree, or with \`git grep\` / \`git ls-files\` in one repository. If it is work your ticket needs, carry on. The board stopped nothing.`;
}
