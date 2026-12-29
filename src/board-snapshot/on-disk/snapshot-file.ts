/**
 * A snapshot's file: its name's stamp, and the write that must succeed before any mutation.
 */

import { SNAPSHOT_DIR } from "./snapshot-directory.ts";
import type { SnapshotWriters } from "./snapshot-file.types.ts";

/**
 * Writes a snapshot, or THROWS the refusal every caller relies on: no snapshot on disk, no mutation (#399).
 * @param path the snapshot file's path
 * @param snapshot the snapshot to write
 * @param io the filesystem writes this makes
 * @param io.writeFile the write of the snapshot file
 * @param io.mkdir the make of the snapshot directory
 */
export function persistSnapshot(path: string, snapshot: object, { writeFile, mkdir }: SnapshotWriters) {
  try {
    mkdir(SNAPSHOT_DIR);
    writeFile(path, JSON.stringify(snapshot, null, 2));
  } catch (error) {
    throw new Error(`board-snapshot: could not write the snapshot to ${path} -- refusing to proceed with `
      + `an unsnapshotted board mutation. ${(error as Error).message}`, { cause: error });
  }
}

/**
 * A filesystem-safe stamp for a snapshot filename, derived from a real timestamp so two snapshots taken
 * seconds apart never collide and a reader can sort them by name.
 * @param date the instant to stamp
 */
export function snapshotStamp(date: Date): string {
  return date.toISOString().replaceAll(/[:.]/g, "-");
}
