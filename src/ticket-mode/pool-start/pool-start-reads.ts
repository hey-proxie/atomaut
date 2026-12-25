// @ts-check
import { dueBlockerKeys, duePaths, recordBlockersFailure } from "../queue/queue-start-reads.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import { READ_RETRY_MS, retryTime } from "../queue/start-reads.ts";
import { headsToRead, readBlockers, readHeads, readPaths } from "./pool-start.ts";
import { readCommittedFiles, readPushedHeads, takeBranchesToRead, takeWorktreesToRead } from "./pool-overlap.ts";
import { declaredPaths, readGenerated, takeGeneratedToRead } from "../generated-files/read.ts";
import { sameList } from "../queue/queue-overlap-stack.ts";
import { log, messageOf, update } from "../pool/pool-state.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { checkTransfers, clonesDueForTransferCheck } from "../repo-holds/transfer-check.ts";
import { isAnyRunAwaitingPushAnswer, repositoriesDueForPushCheck } from "../repo-holds/push-access.ts";
import { warmOrigins } from "../reviewer-port/reviewer-port.ts";
import { attempt, attemptAsync } from "../../lib/attempt.ts";

/** The reads that are out: each ends by itself, and `reading` holds what they are for (`blockers:<key>`, `plan:<key>`), so a run is not read twice at once. */
export type StartReadsState = Readonly<{ pending: Set<Promise<void>>; reading: Set<string> }>;

/** What `reading` holds for the blockers of the run `key`, and for its plan. */
const blockersReading = (key: string): string => `blockers:${key}`;
const planReading = (key: string): string => `plan:${key}`;

/**
 * The first line of what went wrong, as the board says it.
 * @param text the text whose first line is wanted
 */
const firstLine = (text: string): string => text.split("\n")[0];
const whyOf = (err: unknown): string => firstLine(messageOf(err));

/**
 * Bring what a start is decided on up to date, in the pass before `fill`: the runs whose blockers were never read or are too old, and the runs whose plan paths were never read, each not waiting out the retry after a failed
 * read. A read the source can answer without the network is recorded now, so a run that needs none starts in this pass. The others are started beside the pass and NOT waited for (see {@link readBeside}), so a tracker that is
 * slow, down or hung holds the runs it was asked about and no other. A paused queue reads no plan: the plans are read when it is unpaused.
 * A start is decided from what these reads last recorded, so a live read never gates it. The files a run at work has committed are read too, so it holds those and not its whole repository.
 * @param ctx the pool
 * @param wake runs the pass
 */
export function refreshStartReads(ctx: PoolContext, wake: () => Promise<void>): void {
  const { settings, source, store, startReads: { reading } } = ctx;
  const at = ctx.now();
  const queue = store.get();
  const keys = dueBlockerKeys(queue, at).filter((key) => !reading.has(blockersReading(key)));
  const plans = (queue.paused ? [] : duePaths(queue, at)).filter(({ ticket }) => !reading.has(planReading(ticket.key)));
  const remote = source.blockers !== undefined || source.projectSummaries !== undefined;
  if (keys.length > 0 && !remote) void readBlockersAndHeads(ctx, keys).catch((err) => log(`the blockers of ${keys.join(", ")} could not be recorded: ${whyOf(err)}`));
  if (plans.length > 0 && settings.plan === null) void readPaths(ctx, plans).catch((err) => log(`the plans of the queued runs could not be recorded: ${whyOf(err)}`));
  readDueBeside(ctx, { keys, plans, remote, wake });
  readOtherBeside(ctx, wake);
}

/**
 * Start beside the pass the reads of the blockers, when the source is remote, and of the plans, when `settings.plan` is set.
 * @param ctx the pool
 * @param due what is due to be read
 * @param due.keys the keys whose blockers are due
 * @param due.plans the runs whose plans are due
 * @param due.remote whether the source answers over the network
 * @param due.wake runs the pass
 */
function readDueBeside(ctx: PoolContext, due: Readonly<{ keys: readonly string[]; plans: readonly Entry[]; remote: boolean; wake: () => Promise<void> }>): void {
  if (due.keys.length > 0 && due.remote) readBeside(ctx, { held: due.keys.map(blockersReading), read: () => readBlockersAndHeads(ctx, due.keys), wake: due.wake });
  if (due.plans.length > 0 && ctx.settings.plan !== null) readBeside(ctx, { held: due.plans.map(({ ticket }) => planReading(ticket.key)), read: () => readPaths(ctx, due.plans), wake: due.wake });
}

/**
 * Start beside the pass the reads of the branches and worktrees of the runs at work, and of the generated files and transfers, each one read at a time.
 * @param ctx the pool
 * @param wake runs the pass
 */
function readOtherBeside(ctx: PoolContext, wake: () => Promise<void>): void {
  const { reading } = ctx.startReads;
  const branches = reading.has(BRANCHES_READING) ? [] : takeBranchesToRead(ctx);
  if (branches.length > 0) readBeside(ctx, { held: [BRANCHES_READING], read: () => readPushedHeads(ctx, branches), wake });
  const worktrees = reading.has(WORKTREES_READING) ? [] : takeWorktreesToRead(ctx);
  if (worktrees.length > 0) readBeside(ctx, { held: [WORKTREES_READING], read: () => readCommittedFiles(ctx, worktrees), wake });
  readGeneratedBeside(ctx, wake);
  readTransfersBeside(ctx, wake);
}

/**
 * Ask beside the pass whether a clone's repository has moved (HEY-109, `repo-holds/transfer-check.ts`), and whether the board can push where it and the queued runs work (HEY-392, `repo-holds/push-access.ts`): what was not asked about for
 * an hour, one read at a time. It records holds; `wake` runs the pass when they changed, and when a queued run was or is waiting for its first answer.
 *
 * @param ctx the pool
 * @param wake runs the pass
 */
function readTransfersBeside(ctx: PoolContext, wake: () => Promise<void>): void {
  if (ctx.startReads.reading.has(TRANSFERS_READING)) return;
  if (repositoriesDueForPushCheck(ctx).length === 0 && clonesDueForTransferCheck(ctx).length === 0) return;
  const wasAwaited = isAnyRunAwaitingPushAnswer(ctx);
  const before = JSON.stringify(ctx.store.get().repoHolds ?? {});
  const isUnchanged = (): boolean => !wasAwaited && !isAnyRunAwaitingPushAnswer(ctx) && JSON.stringify(ctx.store.get().repoHolds ?? {}) === before;
  const wakeIfChanged = (): Promise<void> => (isUnchanged() ? Promise.resolve() : wake());
  readBeside(ctx, { held: [TRANSFERS_READING], read: async () => checkTransfers(ctx, await warmOrigins(ctx.settings.clones, ctx.deps.originRun, ctx.now)), wake: wakeIfChanged });
}

/**
 * Read beside the pass the generated files each repository declares (A11-558), which the overlap hold leaves out of every claim: the repositories of the pool `ctx` whose declaration was never read or was read ten minutes ago, one read at a
 * time. `wake` runs the pass only when the read changed what the pool `ctx` knows of the declarations, since only then does a start decided on them differ.
 */
function readGeneratedBeside(ctx: PoolContext, wake: () => Promise<void>): void {
  if (ctx.startReads.reading.has(GENERATED_READING)) return;
  const declarations = takeGeneratedToRead(ctx);
  const before = declaredPaths(ctx);
  const wakeIfChanged = (): Promise<void> => (sameList(before, declaredPaths(ctx)) ? Promise.resolve() : wake());
  if (declarations.length > 0) readBeside(ctx, { held: [GENERATED_READING], read: () => readGenerated(ctx, declarations), wake: wakeIfChanged });
}

/**
 * Start `read` beside the pass, not waiting for it, holding `held` against a second read: when it ends they are free to be read again and `wake` decides what its answer lets start.
 * The pool is woken when it ends, so a start waiting on it is decided at once and not at the next pass.
 * @param ctx the pool
 * @param beside the read to start beside the pass
 * @param beside.held what `reading` holds while the read is out
 * @param beside.read the read itself
 * @param beside.wake runs the pass once the read has ended
 */
function readBeside(ctx: PoolContext, beside: Readonly<{ held: readonly string[]; read: () => Promise<void>; wake: () => Promise<void> }>): void {
  const { held, read, wake } = beside;
  const { pending, reading } = ctx.startReads;
  for (const each of held) reading.add(each);
  const mine: Promise<void> = read().catch((err) => log(`a read for a start failed: ${whyOf(err)}`)).then(() => {
    for (const each of held) reading.delete(each);
    return wake().catch((err) => log(`the pass after a read for a start failed: ${whyOf(err)}`));
  }).finally(() => { pending.delete(mine); });
  pending.add(mine);
}

/**
 * Read the blockers of `keys`, and then the heads of their stacked blockers' branches, which a stacked start decides on. Never throws.
 * @param ctx the pool
 * @param keys the keys of the runs whose blockers are read
 */
async function readBlockersAndHeads(ctx: PoolContext, keys: readonly string[]): Promise<void> {
  const read = await readBlockersRecorded(ctx, keys);
  const heads = await attemptAsync(async () => {
    if (headsToRead(ctx, read)) await readHeads(ctx, read);
  });
  if (!heads.ok) log(`${keys.join(", ")}: the heads of the blockers' branches could not be read (${whyOf(heads.error)})`);
}

/**
 * Read the blockers of `keys`. A read that fails, or does not answer in time, records why on each of `keys` it was for, with when the board asks again (from when it started, so the next pass asks), and says so in the log: those runs
 * are held by it while their blockers are unread or too old to start on, and no other run is. A failure that stands is logged once, so a tracker that stays down is not logged on every pass; the retry is recorded each time. Returns the keys whose blockers were read. Never throws.
 * @param ctx the pool
 * @param keys the keys of the runs whose blockers are read
 */
export async function readBlockersRecorded(ctx: PoolContext, keys: readonly string[]): Promise<string[]> {
  const retryAt = ctx.now() + READ_RETRY_MS;
  const failed = await failedBlockerReads(ctx, keys);
  recordReadFailures(ctx, failed, retryAt);
  return keys.filter((key) => !failed.has(key));
}

/**
 * The reads of `keys` that failed, each with why: every key when the read itself threw.
 * @param ctx the pool
 * @param keys the keys of the runs whose blockers are read
 */
async function failedBlockerReads(ctx: PoolContext, keys: readonly string[]): Promise<ReadonlyMap<string, string>> {
  try {
    return await readBlockers(ctx, keys);
  } catch (err) {
    return new Map(keys.map((key) => [key, whyOf(err)]));
  }
}

/**
 * Record each failed read on the runs it was for, and say in the log the failures that are new.
 * @param ctx the pool
 * @param failed the reason each failed key's read failed for
 * @param retryAt when the board asks again
 */
function recordReadFailures(ctx: PoolContext, failed: ReadonlyMap<string, string>, retryAt: number): void {
  const before = ctx.store.get().entries;
  for (const [reason, failedKeys] of groupedByReason(failed)) recordReadFailure(ctx, { before, keys: failedKeys, reason, retryAt });
}

/**
 * Record why one group of keys failed to read, and say in the log when that is new for any of them.
 * @param ctx the pool
 * @param failure the failed keys, the reason they failed for, when the board asks again, and the entries before the failures were recorded
 * @param failure.before the entries before the failures were recorded
 * @param failure.keys the failed keys
 * @param failure.reason the first line of why they failed
 * @param failure.retryAt when the board asks again
 */
function recordReadFailure(ctx: PoolContext, failure: Readonly<{ before: readonly Entry[]; keys: readonly string[]; reason: string; retryAt: number }>): void {
  const { before, keys, reason, retryAt } = failure;
  const isNew = keys.some((key) => before.find((entry) => entry.ticket.key === key)?.blockersFailure?.error !== reason);
  if (isNew) log(`${keys.join(", ")}: the tracker could not say which tickets block ${keys.length === 1 ? "it" : "them"} (${reason}); the board asks again at ${retryTime(retryAt)}`);
  recordFailure(ctx, { keys, error: reason, retryAt });
}

/** The keys of `failed` that failed for the same reason (its first line), by reason. PURE. */
function groupedByReason(failed: ReadonlyMap<string, string>): Map<string, string[]> {
  const grouped = new Map<string, string[]>();
  for (const [key, reason] of failed) grouped.set(firstLine(reason), [...(grouped.get(firstLine(reason)) ?? []), key]);
  return grouped;
}

/**
 * Record why a read failed on the runs it was for. A queue that cannot be written is said, and the failure is not recorded: the read is asked again, as it would be.
 * @param ctx the pool
 * @param failure the read that failed
 * @param failure.keys the keys of the runs the read was for
 * @param failure.error the first line of why the read failed
 * @param failure.retryAt when the board asks again
 */
function recordFailure(ctx: PoolContext, failure: Readonly<{ keys: readonly string[]; error: string; retryAt: number }>): void {
  const { keys, error, retryAt } = failure;
  const recorded = attempt(() => update(ctx, (queue) => recordBlockersFailure(queue, keys, { error, retryAt })));
  if (!recorded.ok) log(`${keys.join(", ")}: why their blockers could not be read was not recorded (${whyOf(recorded.error)})`);
}

/** What `reading` holds while the worktrees of the runs at work are being read (A11-452): one read at a time. */
const WORKTREES_READING = "worktrees";

/** What `reading` holds while the repositories' declarations of generated files are being read (A11-558): one read at a time. */
const GENERATED_READING = "generated";

/** What `reading` holds while the clones' repositories are being asked about (HEY-109): one read at a time. */
const TRANSFERS_READING = "transfers";

/** What `reading` holds while the branches of the runs at work are being read (A11-374): one read at a time. */
const BRANCHES_READING = "branches";

/**
 * Settles once every read {@link refreshStartReads} started has ended and the pass it woke has run (at once when none is out). Never rejects.
 * @param ctx the pool
 */
export async function startReadsSettled(ctx: PoolContext): Promise<void> {
  const { pending } = ctx.startReads;
  while (pending.size > 0) await Promise.all([...pending]);
}
