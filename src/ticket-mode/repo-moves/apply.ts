// @ts-check
/**
 * Putting the board's old addresses right after a transfer (HEY-152): every pull request address the board keeps under a repository's old name is rewritten to the name it has now, from the one record of moves, `queue.repoMoves`.
 *
 * Comparing through the moves (`samePullMoved`, which `heldBy` uses) settles every lookup of a pull request in the queue. The maps keyed by exact address do not look anything up through it: the reviewer's memory, which keeps a head's look and
 * its plan and decisions under `url@head`, and the pool's own copies of it. Those are rewritten, and so is the queue, so that nothing holds one pull request under two spellings. `rewrite.ts` has the pure rewrites; this has the pool's side.
 */
import { attempt } from "../../lib/attempt.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { rememberReviewers } from "../pool-reviewers/pool-reviewers.ts";
import { log, messageOf, update } from "../pool/pool-state.ts";
import type { RepoMoves } from "./moves.ts";
import { moveMap, moveMemoryInPlace, moveQueuePulls, moveReviewerFile, movedValue, moveSet } from "./rewrite.ts";

/**
 * Brings every old address the board keeps up to the names the record of moves gives: the queue, the reviewer memory file, and the pool's own copies of it. Nothing to do, and nothing written, when the state is already right. Called after each transfer check
 * has recorded its answers, which catches an address a worker's outcome file brought back since the last pass.
 *
 * @param ctx the pool
 */
export function applyMoves(ctx: PoolContext): void {
  const queue = ctx.store.get();
  const moves = queue.repoMoves;
  if (moves === undefined || Object.keys(moves).length === 0) return;
  const moved = moveQueuePulls(queue, moves);
  if (moved !== queue) update(ctx, () => moved);
  if (ctx.reviewerOn) moveMemoryFile(ctx, moves);
  if (movePoolCopies(ctx, moves)) rememberReviewers(ctx);
  if (moved !== queue) log("the pull requests recorded under the name of a repository that moved are recorded under its current name now");
}

/**
 * Rewrites the reviewer memory file, which `rememberReviewers` takes in before it writes: left with the old spelling, the pool would read the old keys back as reviewers it did not know. A file that is missing or cannot be read is left alone.
 *
 * @param ctx the pool
 * @param moves the record of moves
 */
function moveMemoryFile(ctx: PoolContext, moves: RepoMoves): void {
  const written = attempt(() => moveReviewerFile(ctx.reviewerFile, moves));
  if (!written.ok) log(`${ctx.reviewerFile} cannot be written, so the reviewers' memory keeps the old name of a moved repository: ${messageOf(written.error)}`);
}

/**
 * Rewrites, in place, the keys of the pool's own sets and maps that hold a pull request by address, and answers whether any changed: the reviewers' memory (which the pool's `reviewerStarted`, `reviewerResumed`, `reviewerReposts` and
 * `reviewerRereviewed` are), the heads it dropped, the refusals it said, the fresh reviewers it already started for a stuck one, the replies it read, the waits it said, the green it saw, the pull requests it read settled, the reviewers it is closing, the re-reviews it owes, and what it did about a pull request's stack merge, base and restack. What the pool re-reads on every sweep (`pullReads`, `offPulls`,
 * the reviewers' waits) is left to be written again under the current name.
 *
 * @param ctx the pool
 * @param moves the record of moves
 */
function movePoolCopies(ctx: PoolContext, moves: RepoMoves): boolean {
  const changed = [moveMemoryInPlace(moves, ctx.reviewerMemory), moveSet(moves, ctx.reviewerDropped), moveSet(moves, ctx.refusedHeads), moveSet(moves, ctx.settledPulls),
    moveSet(moves, ctx.reviewerDialogRestarts), moveSet(moves, ctx.repliesRead), moveSet(moves, ctx.fit.said),
    moveMap(moves, ctx.greenSeen), moveMap(moves, ctx.fit.owed), moveMap(moves, ctx.closing), moveMap(moves, ctx.stackMergeAsked), moveMap(moves, ctx.baseMerges), moveMap(moves, ctx.restacked)];
  for (const [key, ref] of ctx.closing) if (movedValue(moves, ref.pr) !== ref.pr) ctx.closing.set(key, { ...ref, pr: movedValue(moves, ref.pr) });
  return changed.some(Boolean);
}
