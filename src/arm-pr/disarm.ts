import { dequeuePullRequestOf } from "../ticket-port/queue-entry-reads.ts";
import { disableAutoMergeOf, readDisarmSeat } from "../ticket-port/auto-merge-disarm.ts";
import { reads } from "./code-host-reads.ts";
import type { Run } from "./code-host-reads.types.ts";

/**
 * The dequeue, by hand, for the comment: the same mutation `dequeuePullRequestOf` sends, with the pull request's node id.
 * @param id the pull request's node id
 */
const dequeueByHand = (id: string) => reads.dequeueByHandCommand(id);

/**
 * agent-org#1278: a `cross-repo-red` refusal DISARMS the pull request it refuses. The outcome is read from the PR's
 * state after each write (`readDisarmSeat`), never from the exit code. `stuck` is true when the PR is still armed or queued after the disarm, so the caller exits CANNOT_ASK.
 * @param args the PR's number and repo, and the raw run
 * @param args.number the PR's number
 * @param args.repo the repository
 * @param args.run the raw run seam, or undefined
 */
export function disarmRedLeg({ number, repo, run }: { number: string; repo: string; run?: Run; }): {
    disarmed: boolean; outcome: string; stuck: boolean;
} {
  const port = { number, repo, run };
  try {
    return disarmSeatReadback(port);
  } catch (cause) {
    return { disarmed: false, outcome: `the pull request could not be read back (${(cause as Error).message})`, stuck: true };
  }
}

function disarmSeatReadback(port: { number: string; repo: string; run?: Run; }): { disarmed: boolean; outcome: string; stuck: boolean; } {
  const before = readDisarmSeat(port);
  if (before.merged) return mergedOutcome();
  disableAutoMergeQuietly(port);
  const settled = afterDisarm(port, readDisarmSeat(port));
  if ("outcome" in settled) return settled;
  if (settled.armed) return { disarmed: false, outcome: "auto-merge is still enabled after `gh pr merge --disable-auto`", stuck: true };
  return { disarmed: true, outcome: before.queued ? "already in the queue" : "disarmed", stuck: false };
}

type DisarmOutcome = { disarmed: boolean; outcome: string; stuck: boolean; };

function afterDisarm(port: { number: string; repo: string; run?: Run; }, after: ReturnType<typeof readDisarmSeat>): DisarmOutcome | ReturnType<typeof readDisarmSeat> {
  if (after.merged) return mergedOutcome();
  if (!after.queued) return after;
  const refusal = dequeueQueuedPr({ port, after });
  if (refusal !== null) return refusal;
  const reread = readDisarmSeat(port);
  if (reread.merged) return mergedOutcome();
  return reread.queued ? { disarmed: false, outcome: `queued, and still queued after the dequeue; to take it out of the queue run: ${dequeueByHand(reread.id)}`, stuck: true } : reread;
}

function disableAutoMergeQuietly(port: { number: string; repo: string; run?: Run; }): void {
  try {
    disableAutoMergeOf(port);
  } catch {
    // eslint-disable-next-line clean-code/ai-no-inline-comments -- an empty catch gives its reason (no-empty)
    // read back below
  }
}

function dequeueQueuedPr({ port, after }: { port: { number: string; repo: string; run?: Run; }; after: ReturnType<typeof readDisarmSeat>; }): { disarmed: boolean; outcome: string; stuck: boolean; } | null {
  try {
    dequeuePullRequestOf({ pullId: after.id, run: port.run });
    return null;
  } catch (cause) {
    return { disarmed: false, outcome: `queued, and the dequeue failed (${(cause as Error).message}); to take it out of the queue run: ${dequeueByHand(after.id)}`, stuck: true };
  }
}

function mergedOutcome(): DisarmOutcome {
  return { disarmed: false, outcome: "already merged", stuck: false };
}
