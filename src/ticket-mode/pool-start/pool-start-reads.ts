// @ts-check
import { attempt, attemptAsync } from "../../lib/attempt.ts";
import { endingWith } from "../../lib/running-work.ts";
import { declaredPaths, readGenerated, takeGeneratedToRead } from "../generated-files/read.ts";
import { readMoved, takeMovedToRead } from "../moved-paths/read.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log, messageOf, update } from "../pool/pool-state.ts";
import { underWay } from "../pool/work-under-way.ts";
import { isSameKey } from "../queue/queue-blocker-wait.ts";
import { isSameList } from "../queue/queue-overlap-stack.ts";
import { dueBlockerKeys, duePaths, recordBlockersFailure, recordLinksWritten } from "../queue/queue-start-reads.ts";
import type { LinkWrite } from "../queue/queue-start-reads.types.ts";
import { READ_RETRY_MS, retryTime } from "../queue/start-reads.ts";
import { isAnyRunAwaitingPushAnswer, repositoriesDueForPushCheck } from "../repo-holds/push-access.ts";
import { checkTransfers, clonesDueForTransferCheck } from "../repo-holds/transfer-check.ts";
import { warmOrigins } from "../reviewer-port/reviewer-port.ts";
import type { AwaitedWork } from "./index.types.ts";
import { readCommittedFiles, readPushedHeads, takeBranchesToRead, takeWorktreesToRead } from "./pool-overlap.ts";
import { isHeadsToRead, readBlockers, readHeads, readPaths } from "./pool-start.ts";
import type { BesideRead, DueReads, KeysReadFailure, LinkWatchEnd, ReadFailure, Release, StartReadsState } from "./pool-start-reads.types.ts";

/** What `reading` holds for the blockers of the run `key`, and for its plan. */
const blockersReading = (key: string): string => `blockers:${key}`;
const planReading = (key: string): string => `plan:${key}`;

/**
 * The first line of what went wrong, as the board says it.
 * @param text the text whose first line is wanted
 */
const firstLine = (text: string): string => text.split("\n", 1)[0];
const whyOf = (error: unknown): string => firstLine(messageOf(error));

/**
 * Bring what a start is decided on up to date, in the pass before `fill`: the runs whose blockers were never read or are too old, and the runs whose plan paths were never read, each not waiting out the retry after a failed
 * read. A read the source can answer without the network is recorded now, so a run that needs none starts in this pass. The others are started beside the pass and NOT waited for (see {@link readBeside}), so a tracker that is
 * slow, down or hung holds the runs it was asked about and no other. A paused queue reads no plan: the plans are read when it is unpaused.
 * A start is decided from what these reads last recorded, so a live read never gates it. The files a run at work has committed are read too, so it holds those and not its whole repository.
 * @param context the pool
 * @param wake runs the pass
 */
export function refreshStartReads(context: PoolContext, wake: AwaitedWork): void {
  const { settings, source, store, startReads: { reading } } = context;
  const at = context.now();
  const queue = store.get();
  const keys = dueBlockerKeys(queue, at).filter((key) => !reading.has(blockersReading(key)));
  const plans = (queue.paused ? [] : duePaths(queue, at)).filter(({ ticket }) => !reading.has(planReading(ticket.key)));
  const isRemote = source.blockers !== undefined || source.projectSummaries !== undefined;
  if (!isRemote && keys.length > 0) void underWay(context, `the local read of the blockers of ${keys.join(", ")}`, readBlockersAndHeads(context, keys)).catch((error) => log(`the blockers of ${keys.join(", ")} could not be recorded: ${whyOf(error)}`));
  if (plans.length > 0 && settings.plan === null) void underWay(context, "the local read of the plans of the queued runs", readPaths(context, plans)).catch((error) => log(`the plans of the queued runs could not be recorded: ${whyOf(error)}`));
  readDueBeside(context, { keys, plans, remote: isRemote, wake });
  readOtherBeside(context, wake);
}

/**
 * Start beside the pass the reads of the blockers, when the source is remote, and of the plans, when `settings.plan` is set.
 * @param context the pool
 * @param due what is due to be read
 * @param due.keys the keys whose blockers are due
 * @param due.plans the runs whose plans are due
 * @param due.remote whether the source answers over the network
 * @param due.wake runs the pass
 */
function readDueBeside(context: PoolContext, due: DueReads): void {
  const readDue = async (): Promise<void> => { await readBlockersAndHeads(context, due.keys); };
  if (due.keys.length > 0 && due.remote) readBeside(context, { held: due.keys.map(blockersReading), read: readDue, wake: due.wake });
  if (due.plans.length > 0 && context.settings.plan !== null) readBeside(context, { held: due.plans.map(({ ticket }) => planReading(ticket.key)), read: () => readPaths(context, due.plans), wake: due.wake });
}

/**
 * Start beside the pass the reads of the branches and worktrees of the runs at work, and of the generated files and transfers, each one read at a time.
 * @param context the pool
 * @param wake runs the pass
 */
function readOtherBeside(context: PoolContext, wake: AwaitedWork): void {
  const { reading } = context.startReads;
  const branches = reading.has(BRANCHES_READING) ? [] : takeBranchesToRead(context);
  if (branches.length > 0) readBeside(context, { held: [BRANCHES_READING], read: () => readPushedHeads(context, branches), wake });
  const worktrees = reading.has(WORKTREES_READING) ? [] : takeWorktreesToRead(context);
  if (worktrees.length > 0) readBeside(context, { held: [WORKTREES_READING], read: () => readCommittedFiles(context, worktrees), wake });
  readGeneratedBeside(context, wake);
  readMovedBeside(context, wake);
  readTransfersBeside(context, wake);
}

/**
 * Ask beside the pass whether a clone's repository has moved (HEY-109, `repo-holds/transfer-check.ts`), and whether the board can push where it and the queued runs work (HEY-392, `repo-holds/push-access.ts`): what was not asked about for
 * an hour, one read at a time. It records holds; `wake` runs the pass when they changed, and when a queued run was or is waiting for its first answer.
 *
 * @param context the pool
 * @param wake runs the pass
 */
function readTransfersBeside(context: PoolContext, wake: AwaitedWork): void {
  if (context.startReads.reading.has(TRANSFERS_READING)) return;
  if (repositoriesDueForPushCheck(context).length === 0 && clonesDueForTransferCheck(context).length === 0) return;
  const wasAwaited = isAnyRunAwaitingPushAnswer(context);
  const before = JSON.stringify(context.store.get().repoHolds ?? {});
  const isUnchanged = (): boolean => !wasAwaited && !isAnyRunAwaitingPushAnswer(context) && JSON.stringify(context.store.get().repoHolds ?? {}) === before;
  const wakeIfChanged = (): Promise<void> => (isUnchanged() ? Promise.resolve() : wake());
  readBeside(context, { held: [TRANSFERS_READING], read: async () => checkTransfers(context, await warmOrigins(context.settings.clones, context.deps.originRun, context.now)), wake: wakeIfChanged });
}

/**
 * Read beside the pass the generated files each repository declares (A11-558), which the overlap hold leaves out of every claim: the repositories of the pool `context` whose declaration was never read or was read ten minutes ago, one read at a
 * time. `wake` runs the pass only when the read changed what the pool `context` knows of the declarations, since only then does a start decided on them differ.
 */
function readGeneratedBeside(context: PoolContext, wake: AwaitedWork): void {
  if (context.startReads.reading.has(GENERATED_READING)) return;
  const declarations = takeGeneratedToRead(context);
  const before = declaredPaths(context);
  const wakeIfChanged = (): Promise<void> => (isSameList(before, declaredPaths(context)) ? Promise.resolve() : wake());
  if (declarations.length > 0) readBeside(context, { held: [GENERATED_READING], read: () => readGenerated(context, declarations), wake: wakeIfChanged });
}

/** Read beside the pass the claimed paths a merged pull request moved (HEY-444) in the clones of the pool `context`, one read at a time. `wake` runs the pass only when an answer changed. */
function readMovedBeside(context: PoolContext, wake: AwaitedWork): void {
  if (context.startReads.reading.has(MOVED_READING)) return;
  const due = takeMovedToRead(context);
  if (due.size === 0) return;
  let isChanged = false;
  const read = async (): Promise<void> => { isChanged = await readMoved(context, due); };
  readBeside(context, { held: [MOVED_READING], read, wake: () => (isChanged ? wake() : Promise.resolve()) });
}

/**
 * Start `read` beside the pass, not waiting for it, holding `held` against a second read: when it ends they are free to be read again and `wake` decides what its answer lets start.
 * The pool is woken when it ends, so a start waiting on it is decided at once and not at the next pass.
 * @param context the pool
 * @param beside the read to start beside the pass
 * @param beside.held what `reading` holds while the read is out
 * @param beside.read the read itself
 * @param beside.wake runs the pass once the read has ended
 */
function readBeside(context: PoolContext, beside: BesideRead): void {
  const { pending, reading } = context.startReads;
  for (const each of beside.held) reading.add(each);
  const mine = readThenWake(reading, beside);
  pending.add(mine);
  void endingWith(mine, () => { pending.delete(mine); });
}

/** Makes the read of `beside`, frees what it holds in `reading`, and wakes the pool. A failure of either is logged. */
async function readThenWake(reading: Set<string>, beside: BesideRead): Promise<void> {
  const { held, read, wake } = beside;
  const answered = await attemptAsync(read);
  if (!answered.ok) log(`a read for a start failed: ${whyOf(answered.error)}`);
  for (const each of held) reading.delete(each);
  const woken = await attemptAsync(wake);
  if (!woken.ok) log(`the pass after a read for a start failed: ${whyOf(woken.error)}`);
}

/**
 * Read the blockers of `keys`, and then the heads of their stacked blockers' branches, which a stacked start decides on. Never throws.
 * @param context the pool
 * @param keys the keys of the runs whose blockers are read
 * @returns the keys whose blockers were read
 */
async function readBlockersAndHeads(context: PoolContext, keys: readonly string[]): Promise<string[]> {
  const read = await readBlockersRecorded(context, keys);
  const heads = await attemptAsync(async () => {
    if (isHeadsToRead(context, read)) await readHeads(context, read);
  });
  if (!heads.ok) log(`${keys.join(", ")}: the heads of the blockers' branches could not be read (${whyOf(heads.error)})`);
  return read;
}

/**
 * Read the blockers of the queued run `key` now, and the heads of its stacked blockers' branches, not waiting for a pass. While it is out a pass starts no other read of them, and {@link startReadsSettled} waits for it. Never throws.
 * @param context the pool
 * @param key the key of the run whose blockers are read
 * @returns the keys whose blockers were read
 */
export function readBlockersNow(context: PoolContext, key: string): Promise<string[]> {
  const { pending, reading } = context.startReads;
  reading.add(blockersReading(key));
  const read = readBlockersAndHeads(context, [key]);
  const mine = heldUntilEnd(read, () => { reading.delete(blockersReading(key)); pending.delete(mine); });
  pending.add(mine);
  return read;
}

/** Ends once `read` has, and then `release` has run. */
async function heldUntilEnd(read: Promise<unknown>, release: Release): Promise<void> {
  await endingWith(read, release);
}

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
 * Read the blockers of `keys`. A read that fails, or does not answer in time, records why on each of `keys` it was for, with when the board asks again (from when it started, so the next pass asks), and says so in the log: those runs
 * are held by it while their blockers are unread or too old to start on, and no other run is. A failure that stands is logged once, so a tracker that stays down is not logged on every pass; the retry is recorded each time. Returns the keys whose blockers were read. Never throws.
 * A key whose `blocks` link the board wrote while the read was out is read once more before this returns: the answer may be from before the write.
 * @param context the pool
 * @param keys the keys of the runs whose blockers are read
 */
export async function readBlockersRecorded(context: PoolContext, keys: readonly string[]): Promise<string[]> {
  const retryAt = context.now() + READ_RETRY_MS;
  const endWatch = watchLinkWrites(context.startReads);
  const failed = await failedBlockerReads(context, keys);
  const writes = endWatch();
  recordReadFailures(context, failed, retryAt);
  const read = keys.filter((key) => !failed.has(key));
  const overtaken = keys.filter((key) => writes.some(({ waiter }) => isSameKey(waiter, key)));
  return overtaken.length === 0 ? read : [...read.filter((key) => !overtaken.includes(key)), ...(await readOvertaken(context, overtaken, writes))];
}

/**
 * Read the blockers of `keys` once more, what the overtaken read recorded marked out of date first, in the turn it was recorded, so no pass starts a run on it.
 * @param context the pool
 * @param keys the keys a link was written for while they were being read
 * @param writes the links written while the read was out
 */
function readOvertaken(context: PoolContext, keys: readonly string[], writes: readonly LinkWrite[]): Promise<string[]> {
  const marked = attempt(() => update(context, (queue) => recordLinksWritten(queue, writes)));
  if (!marked.ok) log(`${keys.join(", ")}: their blockers could not be marked out of date (${whyOf(marked.error)})`);
  return readBlockersRecorded(context, keys);
}

/**
 * Begin to note the link writes made from now, and give back what ends it, answering those noted.
 * @param startReads the pool's reads that are out
 */
function watchLinkWrites(startReads: StartReadsState): LinkWatchEnd {
  const seen: LinkWrite[] = [];
  const all = watched.get(startReads) ?? new Set<LinkWrite[]>();
  watched.set(startReads, all.add(seen));
  return () => {
    all.delete(seen);
    return seen;
  };
}

/**
 * The reads of `keys` that failed, each with why: every key when the read itself threw.
 * @param context the pool
 * @param keys the keys of the runs whose blockers are read
 */
async function failedBlockerReads(context: PoolContext, keys: readonly string[]): Promise<ReadonlyMap<string, string>> {
  try {
    return await readBlockers(context, keys);
  } catch (error) {
    return new Map(keys.map((key) => [key, whyOf(error)]));
  }
}

/**
 * Record each failed read on the runs it was for, and say in the log the failures that are new.
 * @param context the pool
 * @param failed the reason each failed key's read failed for
 * @param retryAt when the board asks again
 */
function recordReadFailures(context: PoolContext, failed: ReadonlyMap<string, string>, retryAt: number): void {
  const before = context.store.get().entries;
  for (const [reason, failedKeys] of groupedByReason(failed)) recordReadFailure(context, { before, keys: failedKeys, reason, retryAt });
}

/**
 * Record why one group of keys failed to read, and say in the log when that is new for any of them.
 * @param context the pool
 * @param failure the failed keys, the reason they failed for, when the board asks again, and the entries before the failures were recorded
 * @param failure.before the entries before the failures were recorded
 * @param failure.keys the failed keys
 * @param failure.reason the first line of why they failed
 * @param failure.retryAt when the board asks again
 */
function recordReadFailure(context: PoolContext, failure: ReadFailure): void {
  const { before, keys, reason, retryAt } = failure;
  const isNew = keys.some((key) => before.find((entry) => entry.ticket.key === key)?.blockersFailure?.error !== reason);
  if (isNew) log(`${keys.join(", ")}: the tracker could not say which tickets block ${keys.length === 1 ? "it" : "them"} (${reason}); the board asks again at ${retryTime(retryAt)}`);
  recordFailure(context, { keys, error: reason, retryAt });
}

/** The keys of `failed` that failed for the same reason (its first line), by reason. PURE. */
function groupedByReason(failed: ReadonlyMap<string, string>): Map<string, string[]> {
  const grouped = new Map<string, string[]>();
  for (const [key, reason] of failed) grouped.set(firstLine(reason), [...(grouped.get(firstLine(reason)) ?? []), key]);
  return grouped;
}

/**
 * Record why a read failed on the runs it was for. A queue that cannot be written is said, and the failure is not recorded: the read is asked again, as it would be.
 * @param context the pool
 * @param failure the read that failed
 * @param failure.keys the keys of the runs the read was for
 * @param failure.error the first line of why the read failed
 * @param failure.retryAt when the board asks again
 */
function recordFailure(context: PoolContext, failure: KeysReadFailure): void {
  const { keys, error, retryAt } = failure;
  const recorded = attempt(() => update(context, (queue) => recordBlockersFailure(queue, keys, { error, retryAt })));
  if (!recorded.ok) log(`${keys.join(", ")}: why their blockers could not be read was not recorded (${whyOf(recorded.error)})`);
}

/** What `reading` holds while the worktrees of the runs at work are being read (A11-452): one read at a time. */
const WORKTREES_READING = "worktrees";

/** What `reading` holds while the repositories' declarations of generated files are being read (A11-558): one read at a time. */
const GENERATED_READING = "generated";

/** What `reading` holds while the clones are being asked which files moved (HEY-444): one read at a time. */
const MOVED_READING = "moved";

/** What `reading` holds while the clones' repositories are being asked about (HEY-109): one read at a time. */
const TRANSFERS_READING = "transfers";

/** What `reading` holds while the branches of the runs at work are being read (A11-374): one read at a time. */
const BRANCHES_READING = "branches";

/**
 * Settles once every read {@link refreshStartReads} started has ended and the pass it woke has run (at once when none is out). Never rejects.
 * @param context the pool
 */
export async function startReadsSettled(context: PoolContext): Promise<void> {
  const { pending } = context.startReads;
  while (pending.size > 0) await Promise.all(pending);
}
