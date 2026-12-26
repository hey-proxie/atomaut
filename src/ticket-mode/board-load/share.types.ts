// @ts-check
/** The types of the board's share of the host: what a host can stall on, and the board's share of it. */

/** What a host can stall on that the board can be the cause of. */
export type OwnResource = "io" | "cpu";

/** The board's share, from 0 to 1, over the last half minute: of the disk's writes and of all it moved, with the bytes a second the board wrote, the programs it runs counted; and of the CPU time used. Each is null where it cannot be read. */
export type BoardShare = Readonly<{
  disk: Readonly<{ ofWrites: number; ofMoved: number; writtenPerSecond: number }> | null;
  cpu: number | null;
}>;
