// @ts-check
/**
 * A merged pull request is recorded wherever its run is read (HEY-171).
 *
 * On 2026-12-17 two pull requests merged, and an hour later their runs still read `ready-pr`: the tracker did not link the pull requests, no run log line named the commit, and `outcome.json` said "Opened PR 121". One pass per tracker refresh,
 * run among the board's signals (`board-signals/sweep.ts`), does three things for each FINISHED run, in order:
 *   1. asks the code host about a pull request the tracker still reads as open, and records a merge or a close it finds, for every kind of outcome (`adoptNamingPulls` asks only for a `needs-human` or `no-outcome` run);
 *   2. adds the commit and the time to each `merged` event of the run's log, once;
 *   3. writes the pull requests that ended into the run's `outcome.json` (`outcome-file.ts`), once every one of them has.
 * THE FIRST TWO ASK THE CODE HOST, SO EACH IS BOUNDED: a pull request is asked at most every ten minutes and only once its run has been finished for ten, and one pass makes at most {@link MAX_READS} reads, so the first refresh after an upgrade,
 * which finds every old `merged` event without a commit, reads them over a few refreshes and never in one burst.
 */

import * as promises from "node:fs/promises";

import { isSamePull } from "../board-view/pull-url.ts";
import { pullsOf } from "../board-view/view-types-and-filters.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import type { OutcomeFiles } from "./outcome-file.types.ts";
import type { Pass } from "./sweep.types.ts";
import { readEnded } from "./sweep/host-reads.ts";
import { addMergeFacts } from "./sweep/merge-facts.ts";
import { writeOutcomeFiles } from "./sweep/outcome-writes.ts";
import { Budget, finishedRuns,memoryOf } from "./sweep/pass.ts";
import { adoptOpenReads, recordStanding } from "./sweep/recorded-ends.ts";

/**
 * The source of the board's signals that records a merge: see the header. It writes no signal. A failure of one read is logged and the next is made.
 * @param context the pool
 * @param files the file calls the outcome files are read and written with
 */
export async function syncPullMerges(context: PoolContext, files: OutcomeFiles = promises): Promise<void> {
  const pass: Pass = { ctx: context, memory: memoryOf(context), budget: new Budget() };
  for (const entry of finishedRuns(context)) await adoptOpenReads(pass, entry);
  for (const entry of finishedRuns(context)) await addMergeFacts(pass, entry);
  await writeOutcomeFiles(pass, files);
}

/**
 * Ask the code host now how the pull request at `url` stands, because a delivery said it closed or was opened again (HEY-287), and record the answer in each finished run that holds it, without the pass's ten minutes. No finished run holding
 * it short of merged, nothing is asked. A run that recorded it closed records it open again when the host reads it so: the tracker is asked no more about a run that all its pull requests closed.
 * @param context the pool
 * @param url the pull request's address
 */
export async function recordPullStandingNow(context: PoolContext, url: string): Promise<void> {
  const read = holdersOf(context, url).length === 0 ? null : await readEnded(context, url);
  if (read === null) return;
  const pass: Pass = { ctx: context, memory: memoryOf(context), budget: new Budget() };
  for (const { pull, recorded } of holdersOf(context, url)) recordStanding(pass, { pull, read, at: context.now() }, recorded);
}

/**
 * The finished runs of `ctx` that hold the pull request at `url` and have not recorded it merged: the pull request as each holds it, and the state it recorded.
 * @param context the pool
 * @param url the pull request's address
 */
const holdersOf = (context: PoolContext, url: string) => finishedRuns(context).flatMap((entry) => pullsOf(entry)
  .filter((pull) => isSamePull(pull.url, url) && entry.pullStates?.[pull.url] !== "merged")
  .map((pull) => ({ pull: { key: entry.ticket.key, url: pull.url }, recorded: entry.pullStates?.[pull.url] })));
