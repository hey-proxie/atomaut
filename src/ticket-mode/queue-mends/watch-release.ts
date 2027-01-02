// @ts-check
/** What a watch reads of a pull request whose hold after removals the owner released (HEY-693). */
import type { PoolContext } from "../pool/pool-context.types.ts";
import { releaseUnlessHeld } from "../pool-merge-queue/pool-merge-queue/hold-label.ts";
import { failedCount } from "../pr-state-machine/merge-queue-removals/removal-reading.ts";
import { releasedAt } from "./releases.ts";
import type { Watched } from "./watch-release.types.ts";

/**
 * The read and the record of a pull request as the queue's rules are to see them: after a release at this head, the removals before it are gone, and so is a record that counts them. The label is lifted again first, in case the release could not;
 * while it cannot be, the record stands and the next watch asks again.
 * @param context the pool's context, with its state directory and code host
 * @param watched the pull request's address, its read and the record the run holds
 */
export async function afterRelease(context: PoolContext, watched: Watched): Promise<Watched> {
  const { url, read, known } = watched;
  const { head, queue } = read;
  if (head === null || queue === undefined) return watched;
  const at = releasedAt(context.settings.stateDir, url, head);
  if (at === undefined) return watched;
  const since = { ...queue, removals: queue.removals.filter((removal) => removal.at > at) };
  const after = { url, read: { ...read, queue: since }, known };
  const isEnded = known?.step === "held" && known.head === head && known.removals > failedCount(since);
  if (!isEnded) return after;
  return (await releaseUnlessHeld(context, url)) === null ? { ...after, known: undefined } : watched;
}
