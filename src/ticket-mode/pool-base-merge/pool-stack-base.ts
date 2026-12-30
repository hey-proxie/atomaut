// @ts-check
import { attemptAsync } from "../../lib/attempt.ts";
import { stepBaseKey } from "../board-view/steps/step-stack.ts";
import type { StackBaseRecord } from "../board-view/view-types-and-filters.ts";
import { pullsOf } from "../board-view/view-types-and-filters.ts";
import { stackBlockersOf } from "../board-view/waits-on.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { update } from "../pool/pool-state.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import { recordStackBase } from "../queue/queue-transitions.ts";
import { afterConflictCleared, isMergeable, releaseStack, stackBaseIn, stackRef } from "../stacked-pulls/stack-rebase.ts";
import { isMergedIn } from "../stacked-pulls/stack-rebase/merge-base-in.ts";
import { readStackBase, stackBaseFile } from "../stacked-pulls/stack-rebase/stack-base-file.ts";
import type { ClearHandMergedInput, ReleaseStackInput } from "./pool-stack-base.types.ts";

/**
 * The branch the run `entry` was branched from, as the pool `context` keeps it: the one it recorded, or the one `ticket:worktree --from` wrote, matched to its blocker or, for a plan step stacked on the open pull request of the step before it (A11-557),
 * to that step's branch, which is named by {@link stepBaseKey}, since it is no ticket on the board.
 */
export async function stackBaseOf(context: PoolContext, entry: Entry): Promise<StackBaseRecord | undefined> {
  if (entry.stackBase !== undefined) return entry.stackBase;
  const file = await readStackBase(stackBaseFile(context.settings, entry.ticket.key));
  if (file === null) return undefined;
  const key = baseKeyOf(entry, file.branch);
  return key === undefined ? undefined : { key, repo: file.repo, branch: file.branch, sha: file.sha };
}

/** The key the base `branch` of the run `entry` goes by: its blocker's ticket, or the step before it, or undefined when it is neither. PURE. */
function baseKeyOf(entry: Entry, branch: string): string | undefined {
  const blocker = stackBlockersOf(entry).find((candidate) => candidate.branch === branch);
  if (blocker !== undefined) return blocker.key;
  return entry.stepBase?.branch === branch ? stepBaseKey(entry.ticket.key, entry.stepBase) : undefined;
}

/**
 * Whether the base of the run `entry`'s pull request may be moved now: it is finished, or it is a plan step stacked on the step before it (A11-557), whose pull request is open while the step still runs and whose base the board moves
 * the moment the step below merges. Only the base is moved for a run that is not finished: its notes, restack and stack merge wait for it to finish. PURE.
 */
export const canMoveBase = (entry: Entry): boolean => entry.phase === "finished" || entry.stepBase !== undefined;

/**
 * The pull requests of the run `entry`'s stack below it, in the stack's repository, which `stack` names: those of its blocker `blocker`, or, for a plan step stacked on the open pull request of the step before it (A11-557), that one pull request, which no ticket on the board owns. PURE.
 */
export function basePullsOf(entry: Entry, stack: StackBaseRecord, blocker: Entry | undefined): readonly string[] {
  if (entry.stepBase !== undefined && stack.key === stepBaseKey(entry.ticket.key, entry.stepBase)) return [entry.stepBase.url];
  return blocker === undefined ? [] : pullsOf(blocker).filter((pr) => pr.repo === stack.repo).map((pr) => pr.url);
}

/**
 * Let go of the stack base `record` of the run `entry`, which is settled, as the pool `context` keeps it: a conflict merged in by hand into `worktree` is cleared first, where no worker is in
 * the run, and the ref that kept the base reachable in `clone` is deleted.
 */
export async function releaseSettledStack(context: PoolContext, entry: Entry, { record, clone, worktree }: Readonly<ReleaseStackInput>): Promise<void> {
  const key = entry.ticket.key;
  if (isMergeable(entry)) await clearHandMerged(context, { key, record, worktree });
  await attemptAsync(() => releaseStack(context.git, clone, stackRef(key, record.key)));
}

/**
 * The stack base `record` of the run `key`, with its conflict cleared from the queue of `context` when the head it names is already in the branch of `worktree`,
 * where a merge by hand put it. Nothing is merged or pushed. Returns `record` as it was when it names no conflict, or one still to resolve.
 */
export async function clearHandMerged(context: PoolContext, { key, record, worktree }: Readonly<ClearHandMergedInput>): Promise<StackBaseRecord> {
  if (record.conflict === undefined || !await isMergedIn({ git: context.git, worktree, head: record.conflict.head })) return record;
  update(context, (queue) => recordStackBase(queue, key, afterConflictCleared(stackBaseIn(queue, key, record))));
  return afterConflictCleared(record);
}
