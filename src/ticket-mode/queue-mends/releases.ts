/**
 * The owner's releases of the hold after removals (HEY-693), in `queue-mends.json` in the board's state directory, by pull request: the removals up to a release count toward nothing at the head it was made at.
 */
import { join } from "node:path";

import { readKept, writeKept } from "../../lib/state-files/kept-writes.ts";
import { log, messageOf } from "../pool/pool-state.ts";
import type { HeldAt, Release, Releases } from "./releases.types.ts";

const recordPath = (stateDirectory: string): string => join(stateDirectory, "tickets", "queue-mends.json");

/** Record the `release` of the pull request at `url` in `stateDirectory`, which is on the drive once this resolves. REJECTS when the record cannot be read or written. */
export async function recordRelease(stateDirectory: string, url: string, release: Release): Promise<void> {
  const releases = { ...readReleases(stateDirectory), [url]: release };
  await writeKept(recordPath(stateDirectory), JSON.stringify(releases));
}

/** The record in `stateDirectory`. THROWS when it is there and cannot be read. */
function readReleases(stateDirectory: string): Releases {
  const text = readKept(recordPath(stateDirectory));
  return text === null ? {} : (JSON.parse(text.toString()) as Releases);
}

/** Whether the hold of the pull request at `url` at `head` has been released, by the record in `stateDirectory`: a release at that head made since the newest removal it counts (`removedAt`). */
export function isReleased(stateDirectory: string, url: string, { head, removedAt = 0 }: HeldAt): boolean {
  const at = releasedAt(stateDirectory, url, head);
  return at !== undefined && removedAt <= at;
}

/** When the pull request at `url` was released at `head`, by the record in `stateDirectory`; undefined when it was not, or the record cannot be read, which is said: then the hold stands. */
export function releasedAt(stateDirectory: string, url: string, head: string): number | undefined {
  try {
    const release = readReleases(stateDirectory)[url];
    return release?.head === head ? release.at : undefined;
  } catch (error) {
    log(`the record of released holds cannot be read, so ${url} stays held (${messageOf(error)})`);
    return undefined;
  }
}
