// @ts-check
/** The failed tests of the removals a hold is about, read from their runs' logs (HEY-693). */
import { attemptAsync } from "../../lib/attempt.ts";
import type { QueueRemoval } from "../../plugins/contracts/code-host.ts";
import type { QueueFailureJob } from "../../plugins/contracts/code-host/merge-queue.types.ts";
import type { FailedTest, QueueHead } from "../board-view/queue-head.types.ts";
import { failedTestsOf } from "../check-failures/job-failure.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log, messageOf } from "../pool/pool-state.ts";
import { jobsToAnswer } from "../pool-merge-queue/pool-merge-queue/merge-group-reads.ts";
import { isFailedChecks } from "../pr-state-machine/merge-queue-removals/removal-reading.ts";
import { readRemovalFailure } from "../queue-returns/asks.ts";
import type { HeldRead, JobRead, Reading, RemovalTests } from "./read-tests.types.ts";

/**
 * `record` with the failed tests of the removals it counts that were not read yet. A run or a log that cannot be read keeps what is known, and `testsTo` stays before it, so a later hold of the head reads it again.
 * @param context the pool's context, with its code host
 * @param held the pull request whose removals are read
 * @param held.url its address
 * @param held.removals the removals the machine counts
 * @param held.record the record of the head
 */
export async function withFailedTests(context: PoolContext, { url, removals, record }: HeldRead): Promise<QueueHead> {
  const unread = removals.filter((each) => isFailedChecks(each) && each.at > (record.testsTo ?? 0));
  const { tests, testsTo } = await readInOrder(context, { url, removals: unread, record });
  const removedAt = removals.findLast(isFailedChecks)?.at;
  return { ...record, ...(tests.length > 0 && { tests }), ...(testsTo > 0 && { testsTo }), ...(removedAt !== undefined && { removedAt }) };
}

/** The tests and the time read once the `removals` of the pull request at `url` are read on `context`, oldest first, onto what the `record` holds. */
async function readInOrder(context: PoolContext, { url, removals, record }: HeldRead): Promise<Reading> {
  let reading: Reading = { tests: record.tests ?? [], testsTo: record.testsTo ?? 0, isWhole: true };
  for (const removal of removals) reading = added(reading, { at: removal.at, read: await testsOfRemoval(context, url, removal) });
  return reading;
}

/** What is `known` so far with what was `next` read of a removal. PURE. */
function added(known: Reading, next: RemovalTests): Reading {
  const isWhole = known.isWhole && next.read.isWhole;
  return { tests: merged(known.tests, next.read.tests), testsTo: isWhole ? next.at : known.testsTo, isWhole };
}

/** `known` and `read`, each test of each job once. PURE. */
const merged = (known: readonly FailedTest[], read: readonly FailedTest[]): readonly FailedTest[] =>
  new Map([...known, ...read].map((test) => [JSON.stringify([test.job, test.name]), test])).values().toArray();

/** The failed tests of the jobs of the `removal` of the pull request at `url`, by the code host of `context`, and whether every read answered. */
async function testsOfRemoval(context: PoolContext, url: string, removal: QueueRemoval): Promise<JobRead> {
  const failure = await readRemovalFailure(context, url, removal);
  if (failure === null) return { tests: [], isWhole: false };
  const reads: JobRead[] = [];
  for (const job of jobsToAnswer(failure)) reads.push(await testsOfJob(context, job));
  return { tests: reads.flatMap(({ tests }) => tests), isWhole: reads.every(({ isWhole }) => isWhole) };
}

/** The tests the log at `detailsUrl` of the `job` names, by the code host of `context`, or the `job` alone when it names none or cannot be read. */
async function testsOfJob(context: PoolContext, { name: job, detailsUrl }: QueueFailureJob): Promise<JobRead> {
  const read = await attemptAsync(() => context.codeHost.readCheckLog(detailsUrl));
  if (!read.ok) log(`the log of ${job} on ${detailsUrl} could not be read, so its tests are not named: ${messageOf(read.error)}`);
  const text = read.ok ? read.value : null;
  const named = text === null ? [] : failedTestsOf(text).map(({ name, file }) => ({ job, name, ...(file !== undefined && { file }) }));
  return { tests: named.length === 0 ? [{ job }] : named, isWhole: text !== null };
}
