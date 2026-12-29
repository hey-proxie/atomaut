// @ts-check
/**
 * A merged pull request is recorded wherever its run is read (HEY-171).
 *
 * On 2026-12-17 two pull requests merged, and an hour later their runs still read `ready-pr`: the tracker did not link the pull requests, no run log line named the commit, and `outcome.json` said "Opened PR 121". One pass per tracker refresh,
 * run among the board's signals (`board-signals/sweep.ts`), does three things for each FINISHED run, in order:
 *   1. asks the code host about a pull request the tracker still reads as open, and records a merge or a close it finds, for every kind of outcome (`adoptNamingPulls` asks only for a `needs-human` run);
 *   2. adds the commit and the time to each `merged` event of the run's log, once;
 *   3. writes the pull requests that ended into the run's `outcome.json` (`outcome-file.ts`), once every one of them has.
 * THE FIRST TWO ASK THE CODE HOST, SO EACH IS BOUNDED: a pull request is asked at most every ten minutes and only once its run has been finished for ten, and one pass makes at most {@link MAX_READS} reads, so the first refresh after an upgrade,
 * which finds every old `merged` event without a commit, reads them over a few refreshes and never in one burst.
 */
import * as promises from "node:fs/promises";
import { join } from "node:path";

import { attemptAsync, messageOf } from "../../lib/attempt.ts";
import type { CodeHost } from "../../plugins/contracts/code-host.types.ts";
import type { PullMerge } from "../../plugins/contracts/code-host/pull-reads.types.ts";
import { pullLabel } from "../board-view/pull-label.ts";
import { isSamePull } from "../board-view/pull-url.ts";
import { pullsOf } from "../board-view/view-types-and-filters.ts";
import { untilStop } from "../pool/board-stop.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log, runPlace, update } from "../pool/pool-state.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import { replace } from "../queue/queue-entries-and-outcomes.ts";
import { hasLogEvent, logEvent, logOf, markMergedWith, mergedFields } from "../queue/run-log.ts";
import { readAnswered, readMissed } from "../repeated-reads/board-reads.ts";
import { OUTCOME_FILE } from "../ticket-source/outcome.ts";
import { settledPulls, writeSettled } from "./outcome-file.ts";
import type { OutcomeFiles, SettledWriteResult } from "./outcome-file.types.ts";
import type { DueLists, Ended, Memory, Pass, Pull } from "./sweep.types.ts";

/** How long a pull request the tracker reads open is left unasked after the code host was asked about it, and how long its run must have been finished before the host is asked at all, in ms. */
export const OPEN_READ_MS = 10 * 60_000;

/** The most pull requests the code host is asked about in one pass. */
export const MAX_READS = 10;

/** The reads one pass may still make. */
class Budget {
  private left = MAX_READS;

  /** Whether one more read may be made, which it counts. */
  take(): boolean {
    if (this.left <= 0) return false;
    this.left -= 1;
    return true;
  }
}

/** What the host said of a merge it was not asked about: nothing. */
const NOT_SAID = { commit: null, mergedAt: null };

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

/**
 * Record what the host reads of a pull request a run holds, where it differs from the state `recorded`: that it ended, or that a closed one is open again.
 * @param pass what the pass works on
 * @param standing the pull request, what the host read of it, and the time
 * @param recorded the state the run holds
 */
function recordStanding(pass: Pass, standing: Ended, recorded: string | undefined): void {
  if (standing.read.state === "open") {
    if (recorded === "closed") recordReopened(pass, standing.pull);
  } else if (recorded !== standing.read.state) recordEnded(pass, standing);
}

/**
 * Record that a pull request recorded closed is open again.
 * @param pass what the pass works on
 * @param pull the pull request
 */
function recordReopened(pass: Pass, pull: Pull): void {
  pass.memory.closedTimes.delete(pull.url);
  update(pass.ctx, (queue) => replace(queue, pull.key, (entry) => ({ ...entry, pullStates: { ...entry.pullStates, [pull.url]: "open" } })));
  log(`${pull.key}: ${pullLabel(pull.url)} open again (read from the code host)`);
}

/**
 * The pull requests of `entry` whose record says neither merged nor closed.
 * @param entry the run
 */
const openPullsOf = (entry: Entry): string[] => pullsOf(entry).map(({ url }) => url).filter((url) => entry.pullStates?.[url] !== "merged" && entry.pullStates?.[url] !== "closed");

/**
 * Ask the code host about each pull request of `entry` the tracker still reads as open, when its run has been finished for {@link OPEN_READ_MS}, and record the merge or the close it reads. A state the tracker already reads as ended stands.
 * @param pass what the pass works on
 * @param entry the finished run
 */
async function adoptOpenReads(pass: Pass, entry: Entry): Promise<void> {
  if (pass.ctx.now() - (entry.finishedAt ?? pass.ctx.now()) < OPEN_READ_MS) return;
  for (const url of openPullsOf(entry)) await adoptOne(pass, { key: entry.ticket.key, url });
}

/**
 * Ask the code host about one open pull request, if it is due and the pass has a read left, and record what it reads.
 * @param pass what the pass works on
 * @param pull the pull request
 */
async function adoptOne(pass: Pass, pull: Pull): Promise<void> {
  if (!isAskDue(pass, pull.url)) return;
  const read = await readEnded(pass.ctx, pull.url);
  if (read !== null && read.state !== "open") recordEnded(pass, { pull, read, at: pass.ctx.now() });
}

/**
 * Whether the host may be asked about the pull request at `url` now: it was not asked in the last {@link OPEN_READ_MS}, and the pass has a read left. When it may, the time is kept, so a pull request the host keeps failing to read cannot take the budget
 * of every pass from the ones behind it.
 * @param pass what the pass works on
 * @param url the pull request's address
 */
function isAskDue(pass: Pass, url: string): boolean {
  const last = pass.memory.askedAt.get(url);
  const isAskedRecently = last !== undefined && pass.ctx.now() - last < OPEN_READ_MS;
  if (isAskedRecently || !pass.budget.take()) return false;
  pass.memory.askedAt.set(url, pass.ctx.now());
  return true;
}

/**
 * How the pull request at `url` ended, as the code host says it, or null when it cannot be asked. A host without `readPullMerge` is asked `readPullState`, which names the state alone.
 * @param context the pool
 * @param url the pull request's address
 */
async function readEnded(context: PoolContext, url: string): Promise<PullMerge | null> {
  const asked = await attemptAsync(() => askHost(context.codeHost, url));
  const key = `ended ${url}`;
  if (asked.ok) readAnswered(context, key);
  else readMissed(context, { key, service: "github", words: `pull merges: ${pullLabel(url)} could not be read from the code host: ${messageOf(asked.error)}`, undone: "how pull requests ended is not recorded", everyMs: OPEN_READ_MS });
  return asked.ok ? asked.value : null;
}

/**
 * The code host's answer for the pull request at `url`, from `readPullMerge` or, for a host without it, from `readPullState`.
 * @param codeHost the board's code host plugin
 * @param url the pull request's address
 */
async function askHost(codeHost: CodeHost, url: string): Promise<PullMerge | null> {
  if (codeHost.readPullMerge !== undefined) return codeHost.readPullMerge(url);
  const stateText = await codeHost.readPullState(url);
  const state = stateText?.toLowerCase();
  return isPullState(state) ? { state, mergedAt: null, mergeCommit: null, closedAt: null } : null;
}

/** The states a code host says a pull request is in. */
const PULL_STATES: ReadonlySet<string> = new Set(["open", "merged", "closed"]);

/**
 * Whether the host's state, lowercased, is one a pull request can be in. PURE.
 * @param text the state the host said, or none
 */
function isPullState(text: string | undefined): text is PullMerge["state"] {
  return text !== undefined && PULL_STATES.has(text);
}

/**
 * Record that a pull request ended as the host reads it: its state in the run's `pullStates` and, for a merge, one `merged` event with its commit and time. The queue is read again, since the host was asked in between. A close's time is kept for
 * the run's outcome file.
 * @param pass what the pass works on
 * @param ended the pull request, what the host read of it, and the time
 */
function recordEnded(pass: Pass, ended: Ended): void {
  if (ended.read.state === "closed") pass.memory.closedTimes.set(ended.pull.url, ended.read.closedAt);
  update(pass.ctx, (queue) => withEnded(queue, ended));
  log(`${ended.pull.key}: ${pullLabel(ended.pull.url)} ${ended.read.state} (read from the code host, the tracker still read it open)`);
}

/**
 * `queue` with the pull request's state recorded in its run, and, for a merge the log has not seen, a `merged` event. PURE.
 * @param queue the queue of runs
 * @param ended the pull request, what the host read of it, and the time
 */
function withEnded(queue: Queue, ended: Ended): Queue {
  const { pull, read } = ended;
  const state = read.state === "merged" ? "merged" : "closed";
  const recorded = replace(queue, pull.key, (entry) => ({ ...entry, pullStates: { ...entry.pullStates, [pull.url]: state } }));
  if (state === "closed" || hasLogEvent(recorded, pull.key, (event) => event.kind === "merged" && event.url === pull.url)) return recorded;
  return logEvent(recorded, pull.key, { at: ended.at, body: { kind: "merged", url: pull.url, ...mergedFields({ commit: read.mergeCommit, mergedAt: read.mergedAt }) } });
}

/**
 * Add the commit and the time to each `merged` event of `entry`'s log that has none, and read when each closed pull request of the run closed.
 * @param pass what the pass works on
 * @param entry the finished run
 */
async function addMergeFacts(pass: Pass, entry: Entry): Promise<void> {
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

/**
 * Write the outcome files of the finished runs, once the passes of this board that began before this one have written theirs: one file at a time, so an older list never lands after a newer one.
 * @param pass what the pass works on
 * @param files the file calls
 */
async function writeOutcomeFiles(pass: Pass, files: OutcomeFiles): Promise<void> {
  const { turns } = pass.memory;
  const turn = writeAfter(turns.last, pass, files);
  turns.last = turn;
  await turn;
}

async function writeAfter(before: Promise<unknown>, pass: Pass, files: OutcomeFiles): Promise<void> {
  await Promise.allSettled([before]);
  const runs = finishedRuns(pass.ctx);
  for (const { ticket } of untilStop(runs)) await writeOutcomeFile(pass, ticket.key, files);
}

/**
 * Write the pull requests of the run of `key` that ended into its `outcome.json`, once every one of them has and what the file records of each is known. A run whose lists are the ones last written or found is not read. A write that fails is
 * logged and tried again at the next refresh.
 * @param pass what the pass works on
 * @param key the ticket's key
 * @param files the file calls
 */
async function writeOutcomeFile(pass: Pass, key: string, files: OutcomeFiles): Promise<void> {
  const due = listsDue(pass, key);
  if (due === null || pass.memory.written.get(key) === due.lists) return;
  const isStillWanted = (): boolean => listsDue(pass, key)?.lists === due.lists;
  const path = join(runPlace(pass.ctx, due.entry).dir, OUTCOME_FILE);
  const written = await attemptAsync(() => writeSettled(path, due.settled, { files, isStillWanted }));
  if (written.ok) keepWritten(pass, due, written.value);
  else log(`pull merges: ${key}'s ${OUTCOME_FILE} could not be written: ${messageOf(written.error)}; it is tried again at the next refresh`);
}

/**
 * The finished run of ticket `key` as the queue holds it now, and the lists its outcome file is to carry, or null when there are none to write. A batch's file, which several tickets share, is never written.
 * @param pass what the pass works on
 * @param key the ticket's key
 */
function listsDue(pass: Pass, key: string): DueLists | null {
  const queue = pass.ctx.store.get();
  const entry = queue.entries.find((each) => each.ticket.key === key && each.phase === "finished");
  if (entry === undefined || entry.batch !== undefined) return null;
  const settled = settledPulls(entry, logOf(queue, key), pass.memory.closedTimes);
  return settled === null ? null : { entry, settled, lists: JSON.stringify(settled) };
}

/**
 * Remember the lists of a run whose file now needs no other write, and log one that was written. A superseded write is remembered as nothing, so the next refresh decides afresh.
 * @param pass what the pass works on
 * @param due the run and its lists
 * @param result what became of the write
 */
function keepWritten(pass: Pass, due: DueLists, result: SettledWriteResult): void {
  if (result === "superseded") return;
  const { key } = due.entry.ticket;
  pass.memory.written.set(key, due.lists);
  if (result === "written") log(`${key}: ${OUTCOME_FILE} records ${due.settled.merged.length} merged and ${due.settled.closed.length} closed pull requests`);
}

/**
 * The finished runs of `ctx`'s queue now.
 * @param context the pool
 */
const finishedRuns = (context: PoolContext): Entry[] => context.store.get().entries.filter((entry) => entry.phase === "finished");

const memories = new WeakMap<PoolContext, Memory>();

/**
 * What the pass of `ctx` remembers: made when it is first asked for.
 * @param context the pool
 */
function memoryOf(context: PoolContext): Memory {
  const kept = memories.get(context);
  if (kept !== undefined) return kept;
  const made: Memory = { askedAt: new Map(), closedTimes: new Map(), written: new Map(), turns: { last: Promise.resolve() } };
  memories.set(context, made);
  return made;
}
