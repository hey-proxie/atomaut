// @ts-check
/**
 * Which `blocks` links the board wrote while a read of blockers was out (HEY-588): the read's answer may be from before them.
 *
 * @module
 */
import type { LinkWrite } from "../queue/waits/queue-start-reads.types.ts";
import type { LinkWatchEnd, StartReadsState } from "./pool-start-reads.types.ts";

/** The link writes each read of blockers that is out has seen made since it was asked. */
const watched = new WeakMap<StartReadsState, Set<LinkWrite[]>>();

/**
 * Tell every read of blockers that is out of a link write: what it answers may be from before it.
 * @param startReads the pool's reads that are out
 * @param write the link the board made or removed
 */
export function noteLinkWritten(startReads: StartReadsState, write: LinkWrite): void {
  const watches = watched.get(startReads) ?? [];
  for (const seen of watches) seen.push(write);
}

/**
 * Begin to note the link writes made from now, and give back what ends it, answering those noted.
 * @param startReads the pool's reads that are out
 */
export function watchLinkWrites(startReads: StartReadsState): LinkWatchEnd {
  const seen: LinkWrite[] = [];
  const all = watched.get(startReads) ?? new Set<LinkWrite[]>();
  watched.set(startReads, all.add(seen));
  return () => {
    all.delete(seen);
    return seen;
  };
}
