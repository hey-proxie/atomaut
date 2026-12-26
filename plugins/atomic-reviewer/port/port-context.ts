/**
 * The state the atomic reviewer's port runs on: its context, its seams and the defaults each seam falls back to, the accessors that read the board and the gate, and the queue of git work per clone.
 */
import { existsSync } from "node:fs";
import type { Context, QueuedWork, Seat, SleepSeam, TreeMint } from "./port-context.types.ts";
import type { CodeHost } from "../../../src/plugins/contracts/code-host.types.ts";
import type { ReviewerGate, DoorRunAsync } from "../../../src/plugins/manifest.types.ts";



export const boardOf = ({ helpers }: Context) => helpers.board();
export const gateOf = ({ helpers }: Context): ReviewerGate => helpers.gate();

export const spawnOf = (context: Context) => context.seams.spawn ?? gateOf(context).wake.spawnReviewerAsync;
export const checkoutSeam = (context: Context) => context.seams.checkout ?? gateOf(context).wake.prepareReviewCheckoutAsync;
export const reviewDiffSeam = (context: Context) => context.seams.reviewDiff ?? gateOf(context).wake.reviewDiffAsync;
export const removeCheckoutOf = (context: Context) => context.seams.removeCheckout ?? gateOf(context).wake.removeReviewCheckoutAsync;
export const uncommittedPathsOf = (context: Context) => context.seams.uncommittedPaths ?? gateOf(context).wake.uncommittedPathsOfAsync;
export const existsOf = (context: Context) => context.seams.exists ?? existsSync;
export const checkoutPathOf = (context: Context, label: string): string => (context.seams.checkoutOf ?? gateOf(context).wake.reviewCheckoutPath)(label);
export const mintOf = (context: Context, tree: string): Promise<string | null> => (context.seams.mint ?? reviewerTokenMintOf(context))(tree);
export const doorOf = (context: Context): DoorRunAsync => context.seams.door ?? gateOf(context).trust.runDoorAsync;
export const nowOf = (context: Context): number => (context.seams.now ?? Date.now)();
export const sleepOf = (context: Context): SleepSeam => context.seams.sleep ?? ((ms) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
/** The code host the board reads each pull request through: its head, its reviews, its trust and whether its checks settled. `context` is the port's. */
export const codeHostOf = (context: Context): CodeHost => boardOf(context).codeHost();

/**
 * The reviewer's token mint in a checkout, as the gate's own refresh makes it (A11-83): the reason it cannot, or null when the reviewer has a token. `context` is the port's.
 */
export function reviewerTokenMintOf(context: Context): TreeMint {
  return (tree) => {
    const { wake } = gateOf(context);
    return wake.reviewerTokenMinterAsync(wake.reviewerAppOf())(tree);
  };
}

/**
 * Runs `git` work against a clone after the work begun against it before. A synchronous start was one uninterrupted block, so two pull requests of one repository never ran `git fetch` and `git worktree add` or `remove` against its clone at the same
 * time; the steps of two starts now interleave, and git's own locks on the clone would refuse one of them (A11-379). `context` is the port's, `seat` names the clone, and `work` is the git work.
 */
export function onClone<T>(context: Context, seat: Seat, work: QueuedWork<T>): Promise<T> {
  const clone = seat.clone ?? "";
  // eslint-disable-next-line unicorn/prefer-await -- the chain is stored on the clone before it is returned, so the next call of onClone queues behind it
  const run = (context.checkouts.get(clone) ?? Promise.resolve()).then(work, work);
  // eslint-disable-next-line unicorn/prefer-await -- the stored chain must never reject, so a failed step is caught here rather than awaited
  context.checkouts.set(clone, run.catch(() => undefined));
  return run;
}
