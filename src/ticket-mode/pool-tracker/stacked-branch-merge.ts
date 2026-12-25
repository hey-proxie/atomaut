/** Keeps a finished run's stacked branch merged with the branch it was stacked on, when that branch has moved (A11-116, A11-150). */
import { existsSync } from "node:fs";
import { find } from "../queue/queue-entries-and-outcomes.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import { MAX_FEEDBACK_ROUNDS, recordStackBase } from "../queue/queue-transitions.ts";
import { conflictRoundLeft } from "../queue/queue-conflict-rounds.ts";
import type { ConflictOn } from "../queue/queue-conflict-rounds.ts";
import { moveOutcomeHeads } from "../queue/queue-pull-heads.ts";
import { openPulls } from "../board-view/view-types-and-filters.ts";
import type { StackBaseRecord } from "../board-view/view-types-and-filters.ts";
import { doesResumeOnConflict } from "../board-view/pull-status-and-notes.ts";
import { clearHandMerged, releaseSettledStack, stackBaseOf } from "../pool-base-merge/pool-stack-base.ts";
import { startStackConflictRound } from "../pool-watch/pool-watch.ts";
import { log, messageOf, update } from "../pool/pool-state.ts";
import { afterMerge, conflictFeedback, mergeBaseIn, isMergeDue, isMergeable, shouldMergeMovedBlocker, protectStack, remoteHead, stackBaseIn, stackRef } from "../stacked-pulls/stack-rebase.ts";
import type { MergeResult } from "../stacked-pulls/stack-rebase.types.ts";
import { generatedOf } from "../generated-files/read.ts";
import { worktreePath } from "../worktree-ready/worktree.ts";
import { attemptAsync } from "../../lib/attempt.ts";
import { isSettledRun } from "../pool-base-merge/pool-restack-close.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";

type MoveArgs = Parameters<typeof mergeMoved>[0];

/** What a merge that found a blocker moved can say to the open pull requests of the run: a conflict round may start on them, and on which, and how many rounds it may take. */
type RoundFeedback = { roundable: boolean; urls: string[]; conflictOn: ConflictOn; capped: number | undefined };

/**
 * The branch each stacked run was branched from, kept current on the server's own sweep (A11-116, A11-150). Each stacked run keeps its base commit reachable in
 * its clone, and the blocker's branch is read for a move. A finished run with its workspace closed has the blocker's branch merged in by atomaut when it
 * moved, never by its worker, unless the board leaves it alone. A merge that conflicts starts the conflict round of a run the board resumes
 * on one, with a pull request open in the blocker's repository; that round merges the base in and resolves it. A merge that cannot be made for another reason is
 * tried again on the next sweep. A run that is not finished is only told the branch moved.
 * @param ctx the pool's context
 */
export async function rebaseStacked(ctx: PoolContext): Promise<void> {
  const { store } = ctx;
  for (const entry of store.get().entries) {
    if (entry.phase === "queued") continue;
    await checkOneStack(ctx, entry);
  }
}

async function checkOneStack(ctx: PoolContext, entry: Entry): Promise<void> {
  const checked = await attemptAsync(() => rebaseOneStack(ctx, entry));
  if (!checked.ok) log(`${entry.ticket.key}: its stacked branch could not be checked: ${messageOf(checked.error)}`);
}

/**
 * One run's stacked branch, for {@link rebaseStacked}: its base is kept reachable, and a moved branch is merged in, or noted as due. A run whose pull requests all merged or closed,
 * or whose tracker state settled it, no longer needs its base kept. Without its worktree on this machine there is nothing to merge into, and no base to keep reachable for it: nothing is asked of the remote.
 * @param ctx the pool's context
 * @param entry the finished run
 */
async function rebaseOneStack(ctx: PoolContext, entry: Entry): Promise<void> {
  const found = stackBaseOf(ctx, entry);
  if (found === undefined) return;
  if (found !== entry.stackBase) update(ctx, (queue) => recordStackBase(queue, entry.ticket.key, found));
  const clone = ctx.settings.clones[found.repo];
  if (clone === undefined) return;
  const worktree = worktreePath(ctx.settings.worktreeRoot, entry.ticket.key, found.repo);
  if (isSettledRun(entry)) await releaseSettledStack(ctx, entry, { record: found, clone, worktree });
  else if (existsSync(worktree)) await keepStackBase(ctx, entry, { found, clone, worktree });
}

async function keepStackBase(ctx: PoolContext, entry: Entry, { found, clone, worktree }: { found: StackBaseRecord; clone: string; worktree: string }): Promise<void> {
  const { git, store } = ctx;
  const key = entry.ticket.key;
  const ref = stackRef(key, found.key);
  await protectStack(git, clone, { ref, sha: found.sha });
  const head = await remoteHead(git, clone, found.branch);
  const seen = head !== null && head !== found.sha ? head : undefined;
  const record = store.get().entries.find((e) => e.ticket.key === key)?.stackBase ?? found;
  if (seen !== record.seen) update(ctx, (queue) => recordStackBase(queue, key, { ...record, seen }));
  await mergeIntoStack(ctx, key, { found, record, head, worktree });
}

/**
 * Merges a moved blocker branch into the run's branch when the run is still one that may be merged into. Read again now the awaits are over: the run may have been queued again, and a pool that starts it takes no part in this merge.
 * A merge is made into a finished run's branch that no worker is running in: its workspace is closed, and it is not queued again. The lock is taken in the same turn as the check, so a round starting in the pool cannot begin while this merge is in progress.
 * @param ctx the pool's context
 * @param key the run's ticket key
 * @param where the stack base and the merge's inputs
 * @param where.found the stack base as it was found
 * @param where.record the stack base the run has on record
 * @param where.head the head of the blocker's branch, when it was read
 * @param where.worktree the run's worktree
 */
async function mergeIntoStack(ctx: PoolContext, key: string, { found, record, head, worktree }: { found: StackBaseRecord; record: StackBaseRecord; head: string | null; worktree: string }): Promise<void> {
  const fresh = ctx.store.get().entries.find((e) => e.ticket.key === key);
  if (fresh === undefined || !isMergeable(fresh) || ctx.rebasing.has(key)) return;
  ctx.rebasing.add(key);
  await mergeUnderLock({ ctx, entry: fresh, found, record, head, worktree });
}

async function mergeUnderLock(args: MoveArgs): Promise<void> {
  try {
    await mergeMoved(args);
  } finally {
    args.ctx.rebasing.delete(args.entry.ticket.key);
  }
}

/**
 * Merge a moved blocker branch into a finished run's branch, under the sweep's lock (A11-150). A worker's round that merged the conflicting head in by hand
 * has resolved that conflict, so it clears first. A clean merge is recorded. A conflict is recorded, and starts the run's conflict round, only where a round
 * can start on it; elsewhere the merge is tried again on the next sweep, and a round that starts merges the base in first.
 * That clearing is done for any run. The merge is made only into one {@link shouldMergeMovedBlocker} passes as it is now: it may have changed while git was waited on.
 * @param where the run and the merge's inputs
 * @param where.ctx the pool's context
 * @param where.entry the finished run
 * @param where.found the stack base as it was found
 * @param where.record the stack base the run has on record
 * @param where.head the head of the blocker's branch, when it was read
 * @param where.worktree the run's worktree
 */
async function mergeMoved({ ctx, entry, found, record, head, worktree }: { ctx: PoolContext; entry: Entry; found: StackBaseRecord; record: StackBaseRecord; head: string | null; worktree: string }): Promise<void> {
  const { git, store } = ctx;
  const key = entry.ticket.key;
  const current = await clearHandMerged(ctx, { key, record, worktree });
  if (!isMergeDue(current, head) || !shouldMergeMovedBlocker(find(store.get(), key))) return;
  const result = await mergeBaseIn({ git, worktree, own: entry.ticket.branch, base: current });
  const round = recordMergeOutcome({ ctx, entry, found, head, current, result });
  if (result.ok) return;
  if (result.conflict === undefined) return sayMergeRefused(key, found, result.reason);
  if (round.roundable) startStackConflictRound(ctx, key, { feedback: conflictFeedback(round.urls, found, { files: result.conflict, generated: generatedOf(ctx, found.repo) }), on: round.conflictOn });
}

function sayMergeRefused(key: string, found: StackBaseRecord, reason: string): void {
  log(`${key}: the merge of ${found.key} ${reason}`);
}

function recordMergeOutcome({ ctx, entry, found, head, current, result }: { ctx: PoolContext; entry: Entry; found: StackBaseRecord; head: string; current: StackBaseRecord; result: MergeResult }): RoundFeedback {
  const { now, store } = ctx;
  const key = entry.ticket.key;
  const latest = store.get().entries.find((e) => e.ticket.key === key) ?? entry;
  const feedback = roundFeedbackOf(latest, found, head);
  const recorded: MergeResult = !result.ok && result.conflict !== undefined && !feedback.roundable ? { ok: false, reason: result.reason } : result;
  update(ctx, (queue) => recordStackBase(queue, key, afterMerge(stackBaseIn(queue, key, current), head, { result: recorded, now: now(), capped: feedback.capped })));
  moveHeadsOfPush(ctx, key, result);
  return feedback;
}

/**
 * The conflict round a merge that found the run's blocker moved may start: whether it may start on the run's open pull requests in the blocker's repository, which those are, and the conflict they would be at. PURE.
 * @param latest the run as it is now
 * @param found the stack base the merge was made from
 * @param head the head of the blocker's branch, when it was read
 */
function roundFeedbackOf(latest: Entry, found: StackBaseRecord, head: string): RoundFeedback {
  const roundable = doesResumeOnConflict(latest) && openPulls(latest).some((pr) => pr.repo === found.repo);
  const urls = openPulls(latest).filter((pr) => pr.repo === found.repo).map((pr) => pr.url);
  const conflictOn: ConflictOn = Object.fromEntries(urls.map((url) => [url, { base: `${found.key} ${head}` }]));
  const capped = conflictRoundLeft(latest, conflictOn) ? undefined : MAX_FEEDBACK_ROUNDS;
  return { roundable, urls, conflictOn, capped };
}

function moveHeadsOfPush(ctx: PoolContext, key: string, result: MergeResult): void {
  if (!result.ok || result.pushed === undefined) return;
  const { from, to } = result.pushed;
  update(ctx, (queue) => moveOutcomeHeads(queue, key, { from, to }));
}
