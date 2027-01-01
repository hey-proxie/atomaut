/**
 * What a read of a pull request tells a round's record of it (HEY-694, `round-scope.ts`): a spared pull request whose head has moved is held again, and one approved while its round is young is held at once.
 *
 * @module
 */
import type { PoolContext } from "../pool/pool-context.types.ts";
import type { Queue } from "../queue/queue-entries-and-outcomes.ts";
import { scopeAfterRead } from "../queue/rounds/round-scope.ts";
import type { PullNow } from "../queue/rounds/round-scope.types.ts";
import { recordedHolds } from "./store.ts";
import { reconcileAskHold, sweepAfterRunning } from "./sweep.ts";

/** Read each pull request an ask holds or a live round's record watches on `context`, so a push or an approval is seen with no reviewer, and in a repository nobody reviews. */
export async function readWatchedHeads(context: PoolContext): Promise<void> {
  const asked = Object.entries(recordedHolds(context.settings.stateDir) ?? {}).filter(([, hold]) => hold.ask !== undefined);
  const urls = new Set([...asked.map(([url]) => url), ...scopedPulls(context.store.get())]);
  for (const url of urls) await readWatchedHead(context, url);
}

/** The pull requests the record of a live round of `queue` spares or has not yet held. */
const scopedPulls = (queue: Queue): string[] => queue.entries.flatMap(({ phase, roundScope }) =>
  (phase === "finished" || roundScope === undefined ? [] : Object.keys({ ...roundScope.spares, ...roundScope.unapproved })));

async function readWatchedHead(context: PoolContext, url: string): Promise<void> {
  const record = await context.codeHost.readPullRecord?.(url);
  if (record?.state !== "open") return;
  const isApproved = record.reviews.some((review) => review.state === "APPROVED" && review.commit === record.head);
  await reconcileRoundScope(context, url, { head: record.head, isApproved });
  await reconcileAskHold(context, url, record.head);
}

/** Write on the queue of `context` what the read of `url` as `now` changes of a live round's record, and have the code host follow at once. */
export async function reconcileRoundScope(context: PoolContext, url: string, now: PullNow): Promise<void> {
  const queue = context.store.get();
  const next = scopeAfterRead(queue, url, now);
  if (next === queue) return;
  context.store.set(next);
  await sweepAfterRunning(context);
}
