/**
 * module: the board's share of what the host's disk and CPU did in the last half minute, and whether that makes it the main cause of a stall (HEY-274, `docs/design/board-state-events-and-load.md`) -- PURE, but for the looks it keeps
 *
 * HALF A MINUTE, NOT ONE LOOK. A write is counted for its process when it is made and for the disk when it reaches it, up to half a minute later. A longer time would blame the board for a burst long over.
 *
 * THE BOARD CAUSES A DISK STALL when it made at least half of the disk's writes. Two more things must hold, so that a run's stall is not taken for the board's: it moved at least half of all bytes, since a run that reads a lot stalls the disk
 * with few writes; and it wrote at least {@link CAUSE_BYTES_PER_SECOND}, since half of next to nothing stalls no disk.
 */
import type { DiskBytes, Usage } from "./usage.ts";

/** How far back the share is taken over. */
export const SHARE_WINDOW_MS = 30_000;

/** The share of the disk's writes, or of the CPU time used, from which the board is the main cause. */
export const CAUSE_SHARE = 0.5;

/** The writes under which the board is never the cause of a disk stall: the 1 MB/s that HEY-274 allows it. */
export const CAUSE_BYTES_PER_SECOND = 1_000_000;

/** What a host can stall on that the board can be the cause of. */
export type OwnResource = "io" | "cpu";

/** The board's share, from 0 to 1, over the last half minute: of the disk's writes and of all it moved, with the bytes a second the board wrote, the programs it runs counted; and of the CPU time used. Each is null where it cannot be read. */
export type BoardShare = Readonly<{
  disk: Readonly<{ ofWrites: number; ofMoved: number; writtenPerSecond: number }> | null;
  cpu: number | null;
}>;

/** Keeps the looks of the last {@link SHARE_WINDOW_MS}, and the one before a longer gap, since a board that is held looks late; and answers the share over them. */
export class ShareWindow {
  #looks: readonly Usage[] = [];

  /**
   * Take a look at the counters, and answer the share since the oldest look kept, or null for the first.
   *
   * @param usage the counters now
   */
  add(usage: Usage): BoardShare | null {
    const recent = this.#looks.filter(({ at }) => usage.at - at <= SHARE_WINDOW_MS);
    const before = recent.length > 0 ? recent : this.#looks.slice(-1);
    this.#looks = [...before, usage];
    const [oldest] = before;
    return oldest === undefined ? null : shareBetween(oldest, usage);
  }
}

/**
 * The board's share of what was done between two looks. PURE.
 *
 * @param before the counters at the first look
 * @param after the counters at the second
 */
export function shareBetween(before: Usage, after: Usage): BoardShare {
  const disk = before.disk === null || after.disk === null ? null : { board: grown(before.disk.board, after.disk.board), host: grown(before.disk.host, after.disk.host) };
  const cpu = before.cpu === null || after.cpu === null ? null : partOf(after.cpu.boardUsec - before.cpu.boardUsec, after.cpu.hostUsec - before.cpu.hostUsec);
  return { cpu, disk: disk === null ? null : {
    ofWrites: partOf(disk.board.written, disk.host.written),
    ofMoved: partOf(disk.board.written + disk.board.read, disk.host.written + disk.host.read),
    writtenPerSecond: disk.board.written / ((after.at - before.at) / 1000),
  } };
}

const grown = (before: DiskBytes, after: DiskBytes): DiskBytes => ({ read: after.read - before.read, written: after.written - before.written });

/** `part` of `whole`, from 0 to 1: a write counted for the board and not yet for the disk makes the part the larger. PURE. */
const partOf = (part: number, whole: number): number => (whole <= 0 ? 0 : Math.min(1, Math.max(0, part / whole)));

/**
 * What the board is the main cause of, if the host stalls on it. PURE.
 *
 * @param share the board's share, or null when it is not known yet
 */
export function causedBy(share: BoardShare | null): OwnResource[] {
  const { disk = null, cpu = null } = share ?? {};
  const io = disk !== null && disk.ofWrites >= CAUSE_SHARE && disk.ofMoved >= CAUSE_SHARE && disk.writtenPerSecond >= CAUSE_BYTES_PER_SECOND;
  return [...(io ? ["io" as const] : []), ...(cpu !== null && cpu >= CAUSE_SHARE ? ["cpu" as const] : [])];
}
