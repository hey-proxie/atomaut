// @ts-check
/**
 * Putting the board's old addresses right after a transfer (HEY-152): every pull request address the board keeps under a repository's old name is rewritten to the name it has now, from the one record of moves, `queue.repoMoves`.
 *
 * Comparing through the moves (`samePullMoved`, which `heldBy` uses) settles every lookup of a pull request in the queue. The maps keyed by exact address do not look anything up through it: the reviewer's memory, which keeps a head's look and
 * its plan and decisions under `url@head`, and the pool's own copies of it. Those are rewritten, and so is the queue, so that nothing holds one pull request under two spellings. `rewrite.ts` has the pure rewrites; this has the pool's side.
 */
import { attempt } from "../../lib/attempt.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log, messageOf, update } from "../pool/pool-state.ts";
import { rememberReviewers } from "../pool-reviewers/reviewer-start-attempts/memory-file.ts";
import type { RepositoryMoves } from "./moves.types.ts";
import { didMoveMap, didMoveMemoryInPlace, didMoveSet, movedValue, moveQueuePulls, moveReviewerFile } from "./rewrite.ts";

/**
 * Brings every old address the board keeps up to the names the record of moves gives: the queue, the reviewer memory file, and the pool's own copies of it. Nothing to do, and nothing written, when the state is already right. Called after each transfer check
 * has recorded its answers, which catches an address a worker's outcome file brought back since the last pass.
 *
 * @param context the pool
 */
export function applyMoves(context: PoolContext): void {
  const queue = context.store.get();
  const moves = queue.repoMoves;
  if (moves === undefined || Object.keys(moves).length === 0) return;
  const moved = moveQueuePulls(queue, moves);
  if (moved !== queue) update(context, () => moved);
  if (context.reviewerOn) moveMemoryFile(context, moves);
  if (didMovePoolCopies(context, moves)) rememberReviewers(context);
  if (moved !== queue) log("the pull requests recorded under the name of a repository that moved are recorded under its current name now");
}

/**
 * Rewrites the reviewer memory file, which `rememberReviewers` takes in before it writes: left with the old spelling, the pool would read the old keys back as reviewers it did not know. A file that is missing or cannot be read is left alone.
 *
 * @param context the pool
 * @param moves the record of moves
 */
function moveMemoryFile(context: PoolContext, moves: RepositoryMoves): void {
  const written = attempt(() => moveReviewerFile(context.reviewerFile, moves));
  if (!written.ok) log(`${context.reviewerFile} cannot be written, so the reviewers' memory keeps the old name of a moved repository: ${messageOf(written.error)}`);
}

/**
 * Rewrites, in place, the keys of the pool's own sets and maps that hold a pull request by address, and answers whether any changed: the reviewers' memory (which the pool's `reviewerStarted`, `reviewerResumed`, `reviewerReposts` and
 * `reviewerRereviewed` are), the heads it dropped, the refusals it said, the fresh reviewers it already started for a stuck one, the replies it read, the waits it said, the green it saw, the pull requests it read settled, the reviewers it is closing, the re-reviews it owes, and what it did about a pull request's stack merge, base and restack. What the pool re-reads on every sweep (`pullReads`, `offPulls`,
 * the reviewers' waits) is left to be written again under the current name.
 *
 * @param context the pool
 * @param moves the record of moves
 */
function didMovePoolCopies(context: PoolContext, moves: RepositoryMoves): boolean {
  const changed = [didMoveMemoryInPlace(moves, context.reviewerMemory), didMoveSet(moves, context.reviewerDropped), didMoveSet(moves, context.refusedHeads), didMoveSet(moves, context.settledPulls),
    didMoveSet(moves, context.reviewerDialogRestarts), didMoveSet(moves, context.repliesRead), didMoveSet(moves, context.fit.said),
    didMoveMap(moves, context.greenSeen), didMoveMap(moves, context.fit.owed), didMoveMap(moves, context.closing), didMoveMap(moves, context.stackMergeAsked), didMoveMap(moves, context.baseMerges), didMoveMap(moves, context.restacked)];
  for (const [key, ref] of context.closing) if (movedValue(moves, ref.pr) !== ref.pr) context.closing.set(key, { ...ref, pr: movedValue(moves, ref.pr) });
  return changed.some(Boolean);
}
