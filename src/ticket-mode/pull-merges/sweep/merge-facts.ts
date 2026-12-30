// @ts-check
/**
 * The commit and the time added to each `merged` event of a run's log, once, and when each closed pull request of the run closed.
 */

import { pullsOf } from "../../board-view/view-types-and-filters.ts";
import { update } from "../../pool/pool-state.ts";
import type { Entry } from "../../queue/queue-entries-and-outcomes.ts";
import { logOf, markMergedWith } from "../../queue/run-log.ts";
import type { Pass, Pull } from "../sweep.types.ts";
import { isAskDue, readEnded } from "./host-reads.ts";

/** What the host said of a merge it was not asked about: nothing. */
const NOT_SAID = { commit: null, mergedAt: null };

/**
 * Add the commit and the time to each `merged` event of `entry`'s log that has none, and read when each closed pull request of the run closed.
 * @param pass what the pass works on
 * @param entry the finished run
 */
export async function addMergeFacts(pass: Pass, entry: Entry): Promise<void> {
  const { key } = entry.ticket;
  const unread = logOf(pass.ctx.store.get(), key).flatMap((event) => (event.kind === "merged" && event.commit === undefined ? [event.url] : []));
  for (const url of unread) await amendMerge(pass, { key, url });
  const closed = pullsOf(entry).map(({ url }) => url).filter((url) => entry.pullStates?.[url] === "closed" && !pass.memory.closedTimes.has(url));
  for (const url of closed) await readClosedTime(pass, url);
}

/**
 * Amend the `merged` event of one pull request with one read of the host. A read that fails, or says the pull request has not merged, leaves the event for the next refresh; one that answers no commit records null, so it is not asked again. A host
 * without `readPullMerge` is asked nothing: it records null for both.
 * @param pass what the pass works on
 * @param pull the pull request
 */
async function amendMerge(pass: Pass, pull: Pull): Promise<void> {
  const { ctx } = pass;
  if (ctx.codeHost.readPullMerge === undefined) update(ctx, (queue) => markMergedWith(queue, pull, NOT_SAID));
  else if (isAskDue(pass, pull.url)) await amendFromHost(pass, pull);
}

/**
 * Read the host for the merge of `pull` and amend its `merged` event with what it says.
 * @param pass what the pass works on
 * @param pull the pull request
 */
async function amendFromHost(pass: Pass, pull: Pull): Promise<void> {
  const read = await readEnded(pass.ctx, pull.url);
  if (read?.state === "merged") update(pass.ctx, (queue) => markMergedWith(queue, pull, { commit: read.mergeCommit, mergedAt: read.mergedAt }));
}

/**
 * Keep when the closed pull request at `url` closed, from one read of the host: null for a host that cannot say. A read that fails is tried again at the next refresh.
 * @param pass what the pass works on
 * @param url the pull request's address
 */
async function readClosedTime(pass: Pass, url: string): Promise<void> {
  if (pass.ctx.codeHost.readPullMerge === undefined) pass.memory.closedTimes.set(url, null);
  else if (isAskDue(pass, url)) await keepClosedTime(pass, url);
}

/**
 * Read the host for when the pull request at `url` closed, and keep it.
 * @param pass what the pass works on
 * @param url the pull request's address
 */
async function keepClosedTime(pass: Pass, url: string): Promise<void> {
  const read = await readEnded(pass.ctx, url);
  if (read !== null) pass.memory.closedTimes.set(url, read.closedAt);
}
