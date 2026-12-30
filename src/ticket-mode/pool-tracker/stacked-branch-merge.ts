/** Keeps a finished run's stacked branch merged with the branch it was stacked on, when that branch has moved (A11-116, A11-150). */
import { existsSync } from "node:fs";

import { attemptAsync } from "../../lib/attempt.ts";
import { doesResumeOnConflict } from "../board-view/pull-status-and-notes/pull-watch.ts";
import type { StackBaseRecord } from "../board-view/view-types-and-filters.ts";
import { openPulls } from "../board-view/view-types-and-filters.ts";
import { generatedOf } from "../generated-files/read.ts";
import { untilStop } from "../pool/board-stop.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log, messageOf, update } from "../pool/pool-state.ts";
import { isSettledRun } from "../pool-base-merge/pool-restack-close.ts";
import { clearHandMerged, releaseSettledStack, stackBaseOf } from "../pool-base-merge/pool-stack-base.ts";
import { startStackConflictRound } from "../pool-watch/feedback-watch/feedback-rounds.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import { find } from "../queue/queue-entries-and-outcomes.ts";
import { MAX_FEEDBACK_ROUNDS, recordStackBase } from "../queue/queue-transitions.ts";
import { moveOutcomeHeads } from "../queue/review/queue-pull-heads.ts";
import { isConflictRoundLeft } from "../queue/rounds/queue-conflict-rounds.ts";
import type { ConflictOn } from "../queue/rounds/queue-conflict-rounds.types.ts";
import { afterMerge, conflictFeedback, isMergeable, isMergeDue, protectStack, remoteHead, shouldMergeMovedBlocker, stackBaseIn, stackRef } from "../stacked-pulls/stack-rebase.ts";
import type { MergeResult } from "../stacked-pulls/stack-rebase.types.ts";
import { mergeBaseIn } from "../stacked-pulls/stack-rebase/merge-base-in.ts";
import { worktreePath } from "../worktree-ready/worktree.ts";
import type { KeepStackBaseInput, MergeIntoStackInput, MergeMovedInput, MergeOutcomeInput, RoundFeedback } from "./stacked-branch-merge.types.ts";

type MoveArguments = Parameters<typeof mergeMoved>[0];


/**
 * The branch each stacked run was branched from, kept current on the server's own sweep (A11-116, A11-150). Each stacked run keeps its base commit reachable in
 * its clone, and the blocker's branch is read for a move. A finished run with its workspace closed has the blocker's branch merged in by atomaut when it
 * moved, never by its worker, unless the board leaves it alone. A merge that conflicts starts the conflict round of a run the board resumes
 * on one, with a pull request open in the blocker's repository; that round merges the base in and resolves it. A merge that cannot be made for another reason is
 * tried again on the next sweep. A run that is not finished is only told the branch moved.
 * @param context the pool's context
 */
export async function rebaseStacked(context: PoolContext): Promise<void> {
  const { store } = context;
  for (const entry of untilStop(store.get().entries)) {
    if (entry.phase === "queued") continue;
    await checkOneStack(context, entry);
  }
}

async function checkOneStack(context: PoolContext, entry: Entry): Promise<void> {
  const checked = await attemptAsync(() => rebaseOneStack(context, entry));
  if (!checked.ok) log(`${entry.ticket.key}: its stacked branch could not be checked: ${messageOf(checked.error)}`);
}

/**
 * One run's stacked branch, for {@link rebaseStacked}: its base is kept reachable, and a moved branch is merged in, or noted as due. A run whose pull requests all merged or closed,
 * or whose tracker state settled it, no longer needs its base kept. Without its worktree on this machine there is nothing to merge into, and no base to keep reachable for it: nothing is asked of the remote.
 * @param context the pool's context
 * @param entry the finished run
 */
async function rebaseOneStack(context: PoolContext, entry: Entry): Promise<void> {
  const read = await stackBaseOf(context, entry);
  const now = context.store.get().entries.find((each) => each.ticket.key === entry.ticket.key);
  if (read === undefined || now === undefined) return;
  const found = now.stackBase ?? read;
  if (found !== now.stackBase) update(context, (queue) => recordStackBase(queue, entry.ticket.key, found));
  const clone = context.settings.clones[found.repo];
  if (clone === undefined) return;
  const worktree = worktreePath(context.settings.worktreeRoot, entry.ticket.key, found.repo);
  if (isSettledRun(now)) await releaseSettledStack(context, now, { record: found, clone, worktree });
  else if (existsSync(worktree)) await keepStackBase(context, now, { found, clone, worktree });
}

async function keepStackBase(context: PoolContext, entry: Entry, { found, clone, worktree }: KeepStackBaseInput): Promise<void> {
  const { git, store } = context;
  const key = entry.ticket.key;
  const ref = stackRef(key, found.key);
  await protectStack(git, clone, { ref, sha: found.sha });
  const head = await remoteHead(git, clone, found.branch);
  const seen = head === null || head === found.sha ? undefined : head;
  const record = store.get().entries.find((each) => each.ticket.key === key)?.stackBase ?? found;
  if (seen !== record.seen) update(context, (queue) => recordStackBase(queue, key, { ...record, seen }));
  await mergeIntoStack(context, key, { found, record, head, worktree });
}

/**
 * Merges a moved blocker branch into the run's branch when the run is still one that may be merged into. Read again now the awaits are over: the run may have been queued again, and a pool that starts it takes no part in this merge.
 * A merge is made into a finished run's branch that no worker is running in: its workspace is closed, and it is not queued again. The lock is taken in the same turn as the check, so a round starting in the pool cannot begin while this merge is in progress.
 * @param context the pool's context
 * @param key the run's ticket key
 * @param where the stack base and the merge's inputs
 * @param where.found the stack base as it was found
 * @param where.record the stack base the run has on record
 * @param where.head the head of the blocker's branch, when it was read
 * @param where.worktree the run's worktree
 */
async function mergeIntoStack(context: PoolContext, key: string, { found, record, head, worktree }: MergeIntoStackInput): Promise<void> {
  const fresh = context.store.get().entries.find((each) => each.ticket.key === key);
  if (fresh === undefined || !isMergeable(fresh) || context.rebasing.has(key)) return;
  context.rebasing.add(key);
  await mergeUnderLock({ context, entry: fresh, found, record, head, worktree });
}

async function mergeUnderLock(arguments_: MoveArguments): Promise<void> {
  try {
    await mergeMoved(arguments_);
  } finally {
    arguments_.context.rebasing.delete(arguments_.entry.ticket.key);
  }
}

/**
 * Merge a moved blocker branch into a finished run's branch, under the sweep's lock (A11-150). A worker's round that merged the conflicting head in by hand
 * has resolved that conflict, so it clears first. A clean merge is recorded. A conflict is recorded, and starts the run's conflict round, only where a round
 * can start on it; elsewhere the merge is tried again on the next sweep, and a round that starts merges the base in first.
 * That clearing is done for any run. The merge is made only into one {@link shouldMergeMovedBlocker} passes as it is now: it may have changed while git was waited on.
 * @param where the run and the merge's inputs
 * @param where.context the pool's context
 * @param where.entry the finished run
 * @param where.found the stack base as it was found
 * @param where.record the stack base the run has on record
 * @param where.head the head of the blocker's branch, when it was read
 * @param where.worktree the run's worktree
 */
async function mergeMoved({ context, entry, found, record, head, worktree }: MergeMovedInput): Promise<void> {
  const { git, store } = context;
  const key = entry.ticket.key;
  const current = await clearHandMerged(context, { key, record, worktree });
  if (!isMergeDue(current, head) || !shouldMergeMovedBlocker(find(store.get(), key))) return;
  const result = await mergeBaseIn({ git, worktree, own: entry.ticket.branch, base: current });
  const round = recordMergeOutcome({ context, entry, found, head, current, result });
  if (result.ok) return;
  if (result.conflict === undefined) return sayMergeRefused(key, found, result.reason);
  if (round.roundable) startStackConflictRound(context, key, { feedback: conflictFeedback(round.urls, found, { files: result.conflict, generated: generatedOf(context, found.repo) }), on: round.conflictOn });
}

function sayMergeRefused(key: string, found: StackBaseRecord, reason: string): void {
  log(`${key}: the merge of ${found.key} ${reason}`);
}

function recordMergeOutcome({ context, entry, found, head, current, result }: MergeOutcomeInput): RoundFeedback {
  const { now, store } = context;
  const key = entry.ticket.key;
  const latest = store.get().entries.find((each) => each.ticket.key === key) ?? entry;
  const feedback = roundFeedbackOf(latest, found, head);
  const recorded: MergeResult = result.ok || result.conflict === undefined || feedback.roundable ? result : { ok: false, reason: result.reason };
  update(context, (queue) => recordStackBase(queue, key, afterMerge(stackBaseIn(queue, key, current), head, { result: recorded, now: now(), capped: feedback.capped })));
  moveHeadsOfPush(context, key, result);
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
  const capped = isConflictRoundLeft(latest, conflictOn) ? undefined : MAX_FEEDBACK_ROUNDS;
  return { roundable, urls, conflictOn, capped };
}

function moveHeadsOfPush(context: PoolContext, key: string, result: MergeResult): void {
  if (!result.ok || result.pushed === undefined) return;
  const { from, to } = result.pushed;
  update(context, (queue) => moveOutcomeHeads(queue, key, { from, to }));
}
