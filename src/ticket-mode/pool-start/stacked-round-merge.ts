/**
 * Merging a stacked review round's blocker branch into the round's branch before the round starts, and the feedback a conflicting or held merge leaves for the round.
 */
import { openPulls } from "../board-view/view-types-and-filters.ts";
import { generatedOf } from "../generated-files/read.ts";
import { isFallbackLeft, withFallback } from "../outside-calls/fallback-once.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log, update } from "../pool/pool-state.ts";
import { mergeCommand } from "../pool-settle/pool-outcome.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import { replace } from "../queue/queue-entries-and-outcomes.ts";
import { recordStackBase } from "../queue/queue-transitions.ts";
import { isCapPlanner } from "../queue/rounds/queue-cap.ts";
import { afterMerge, conflictFeedback, remoteHead, stackBaseIn } from "../stacked-pulls/stack-rebase.ts";
import { mergeBaseIn } from "../stacked-pulls/stack-rebase/merge-base-in.ts";
import { worktreePath } from "../worktree-ready/worktree.ts";
import type { RoundMerge, StackBaseMerge } from "./stacked-round-merge.types.ts";

/** A stacked review round's merge before it starts, when there is nothing to merge in, or none could be made (A11-150). */
export const NO_MERGE = { held: null, feedback: null } as const;

/**
 * The run as its round starts on it, when its merge of the blocker's branch conflicted (A11-150): an asked round is given the conflict as its feedback, and a
 * round the board started keeps its own feedback, with the conflict line after it. An approval round keeps its brief as it is: `approvedRound` already has the
 * worker merge a conflicting base first, and the feedback it would take here would replace its instruction to mark the draft ready. PURE.
 * @param entry the queued run as its round starts on it
 * @param feedback the conflict line of the merge
 */
export const withConflict = (entry: Entry, feedback: string): Entry => {
  if (entry.asked === true) return { ...entry, feedback };
  if (entry.feedback === undefined) return entry;
  return { ...entry, feedback: `${entry.feedback}\n${feedback}` };
};

/** Whether the round `entry` would carry a note of the held merge: a worker's round with feedback of its own, or one a person asked for. An approval round keeps its brief as it is, and a planner's round changes no code. PURE. */
const hasMergeNote = (entry: Entry): boolean => withConflict(entry, "") !== entry && !isCapPlanner(entry) && entry.standoff?.stage !== "planner";

/**
 * A stacked review round `entry` whose blocker branch the board could not merge, for a reason other than a conflict, starts anyway, once (A11-490): the fallback is recorded as taken on the pool's queue (`context`), and the
 * round's feedback says the board's merge failed, why (`held`), and the command that makes it. Null once the fallback is spent: the run then parks as it did.
 */
export function heldMergeOnce(context: PoolContext, entry: Entry, held: string): string | null {
  const base = entry.stackBase;
  if (base === undefined || !isFallbackLeft(entry, "blocker-merge") || !hasMergeNote(entry)) return null;
  update(context, (queue) => replace(queue, entry.ticket.key, (each) => withFallback(each, "blocker-merge")));
  log(`${entry.ticket.key}: ${held}, so its round starts anyway, once, with the merge left to its worker, instead of parking it for a person`);
  return `The board could not merge ${base.key}'s branch into yours before this round: ${held}. Merge it first in \`${base.repo}\` with \`${mergeCommand(base.branch)}\`, resolve what it reports and push, then answer the rest of this round.`;
}

/**
 * Merge a stacked review round's blocker branch in before it starts, so the round begins on the merged branch (A11-116, A11-150). Returns why the run cannot
 * start on it, and, when the merge conflicted, the feedback the round starts with: the conflict lines, so that the round merges the base in first. A merge that
 * fails for another reason is `held`: its round starts once with the merge left to the worker ({@link heldMergeOnce}, A11-490), and after that ends the run needing a person's look. The lock is taken before the first await, in the same turn as the sweep's check (`rebaseOneStack`), so no merge runs in this worktree beside this one.
 * @param context the pool
 * @param entry the stacked review round to merge for
 */
export async function mergeBeforeRound(context: PoolContext, entry: Entry): Promise<RoundMerge> {
  const key = entry.ticket.key;
  const record = entry.stackBase;
  const clone = record === undefined ? undefined : context.settings.clones[record.repo];
  if (record === undefined || clone === undefined) return NO_MERGE;
  context.rebasing.add(key);
  return mergeWhileRebasing({ ctx: context, entry, record, clone });
}

async function mergeWhileRebasing({ ctx: context, entry, record, clone }: StackBaseMerge): Promise<RoundMerge> {
  try {
    return await mergeStackBase({ ctx: context, entry, record, clone });
  } finally {
    context.rebasing.delete(entry.ticket.key);
  }
}

async function mergeStackBase({ ctx: context, entry, record, clone }: StackBaseMerge): Promise<RoundMerge> {
  const { git, now, settings, store } = context;
  const key = entry.ticket.key;
  const head = await remoteHead(git, clone, record.branch);
  if (head === null || head === record.sha) return NO_MERGE;
  const result = await mergeBaseIn({ git, worktree: worktreePath(settings.worktreeRoot, key, record.repo), own: entry.ticket.branch, base: record });
  update(context, (queue) => recordStackBase(queue, key, afterMerge(stackBaseIn(queue, key, record), head, { result, now: now() })));
  if (result.ok) return NO_MERGE;
  if (result.conflict === undefined) return { held: `Merging ${record.key} into the branch ${result.reason}`, feedback: null };
  const pulls = openPulls(store.get().entries.find((each) => each.ticket.key === key) ?? entry);
  return { held: null, feedback: conflictFeedback(pulls.filter((pr) => pr.repo === record.repo).map((pr) => pr.url), record, { files: result.conflict, generated: generatedOf(context, record.repo) }) };
}
