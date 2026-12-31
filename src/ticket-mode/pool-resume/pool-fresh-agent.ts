// @ts-check
/**
 * One fresh agent on a run's own branch before the board parks it for a person (A11-490, F2 of `docs/human-waits.md`).
 *
 * AN IDLE OR STUCK RUN PARKED FOR A PERSON ALTHOUGH NOTHING ON THE ESCALATION LIST WAS INVOLVED: idle at a prompt after the board's one resume, a changes-requested review standing an hour with the worker idle, a
 * planner's round that left no usable decision, or an agent that stopped with no outcome file. a11ign#5751 (A11-457) sat at changes requested for 11 hours on 2026-12-05. Each of those sites now asks here first: the
 * run's agent is closed and the run is queued again as the same kind of run, in the same ticket folder, so on the same worktree and branch, with no session to resume. Its brief says why the agent before it was
 * replaced. Each site does this once per ticket (`fallback-once.ts`); the second time, the caller parks the run as it always did. Every start waits for the closes that are out (`closesSettled`), so the fresh agent never
 * opens beside the one it replaces.
 */
import { isFallbackLeft, requeueFresh } from "../outside-calls/fallback-once.ts";
import { closeWorkspaceLater } from "../pool/pool-close.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { herdrRefusal } from "../pool/pool-herdr.ts";
import { forgetRun, log, runPlace, update } from "../pool/pool-state.ts";
import { recordReplacedRound } from "../pool-settle/round-records.ts";
import { type Entry, find } from "../queue/queue-entries-and-outcomes.ts";
import type { Replacement } from "./pool-fresh-agent.types.ts";

/**
 * Replace the agent of the running `entry` with a fresh one, once for the site the replacement `run` names (A11-490): its workspace is closed, and it is queued again at the back of the queue as the same run, with no session to resume and a brief
 * that says `run.why`. `context` is the pool's; the run is judged as the store holds it now, since a caller may hold a copy read before an await. True when it was; false when the site's fallback is spent or the run is not one the board may replace, and the caller parks it as it did.
 */
export function freshAgentOnce(context: PoolContext, entry: Entry, run: Replacement): boolean {
  const key = entry.ticket.key;
  const live = find(context.store.get(), key);
  if (live === undefined || !isReplaceable(live) || !isFallbackLeft(live, run.site)) return false;
  recordReplacedRound(context, live);
  closeReplaced(context, live);
  forgetRun(context, runPlace(context, live).name);
  update(context, (queue) => requeueFresh(queue, key, { ...run, at: context.now() }));
  log(`${key}: ${run.why}, so its agent was closed and the run queued again with a fresh agent on the same branch, once, instead of parking it for a person`);
  context.wake.run();
  return true;
}

/** Close the workspace of the replaced agent `entry`, beside the pass that `context` runs; a refusal is said, since the fresh agent then opens while the old one may still be there. */
export function closeReplaced(context: PoolContext, entry: Entry): void {
  const { workspace } = entry;
  if (workspace === undefined) return;
  closeWorkspaceLater(context, workspace, (error) => {
    if (!herdrRefusal(error).includes("workspace_not_found")) log(`${entry.ticket.key}: its workspace ${workspace} could not be closed as its agent was replaced (${herdrRefusal(error)}); close it by hand if the old agent is still there`);
  });
}

/**
 * Whether the board may replace the agent of the run `entry` with a fresh one: a live run of one ticket that the board started. A batch's planning run is shared by its tickets, a talk session is a person's, a parked run a
 * person answered is their conversation, and the planner's round for a wait cycle stands in for a run it gives back when it ends: each of those parks as it did. A fresh planner (A11-492) is held to the same rule.
 */
export const isReplaceable = (entry: Entry): boolean => entry.phase === "running" && doesBoardOwnRun(entry) && !isAnsweredByPerson(entry);

/** Whether `entry` is a run of one ticket that the board started and owns: not a batch's run, a talk session or the planner's round for a wait cycle. PURE. */
export const doesBoardOwnRun = (entry: Entry): boolean => entry.batch === undefined && entry.talk !== true && entry.cycleRound === undefined;

/** Whether the live run is a parked one a person answered: its agent went on in the round the run parked on, so its last recorded round (`outcomeRun`) ended after the run started (`startedAt`). PURE. */
export const isAnsweredByPerson = ({ startedAt, outcomeRun }: Entry): boolean => {
  const lastEnd = outcomeRun?.rounds.at(-1)?.endedAt;
  return startedAt !== undefined && lastEnd !== undefined && startedAt <= lastEnd;
};
