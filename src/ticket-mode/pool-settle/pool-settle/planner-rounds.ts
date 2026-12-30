// @ts-check
/**
 * The end of a planner's round: its decision taken and recorded, or the same round started once more (A11-490), and the wait cycle's round (A11-497).
 */

import { closeWorkspaceLater } from "../../pool/pool-close.ts";
import type { PoolContext } from "../../pool/pool-context.types.ts";
import { forgetRun, isSameRun, runPlace } from "../../pool/pool-state.ts";
import { recordCycleDecision, settleCycleRound } from "../../pool/standoff/pool-cycle.ts";
import { freshAgentOnce } from "../../pool-resume/pool-fresh-agent.ts";
import type { Entry } from "../../queue/queue-entries-and-outcomes.ts";
import { appendOutcomes, roundEndsAt } from "../round-records.ts";
import { end, settleFailed, whileHolding } from "../run-end.ts";
import { settleInBackground } from "./background.ts";
import type { PlannerSettling, UndecidedRound } from "./planner-rounds.types.ts";

/**
 * A planner's round ended `reviewed`: `decide` reads its decision and attaches an amended plan first; the round then ends as any review round does, and `record` writes the decision on the run. A decision that cannot be taken (none written, or an amended plan
 * the board refuses or cannot attach) starts the same planner's round once more with a fresh agent (A11-490), and the second time ends the round for a person with `what` and the reason.
 * @param context the pool the run is on
 * @param entry the run whose planner's round ended
 * @param settling what settles the round: `what` names it, `decide` reads its decision and `record` writes the decision on the run
 * @param settling.what the round's name, for the reason a person reads
 * @param settling.decide reads the decision and attaches any amended plan, giving the decision or the words that refuse it
 * @param settling.record writes the decision on the run once it is taken
 */
export async function settlePlannerOf<Decided>(context: PoolContext, entry: Entry, { what, decide, record }: PlannerSettling<Decided>): Promise<void> {
  return whileHolding(context, entry, async () => {
    const settled = await decide();
    if (!isSameRun(context, entry)) return;
    if ("refused" in settled) return endUndecided(context, entry, { what, refused: settled.refused });
    end(context, entry, { kind: "reviewed", prs: entry.review ?? [] });
    record(entry.ticket.key, settled.decided);
  });
}

/**
 * The planner's round `entry` (`what` names it) left no decision the board can take, for the reason `refused`: the same round starts once more with a fresh agent, told why (A11-490), and the second time it ends for a
 * person with `what` and the reason.
 * @param context the pool's context
 * @param entry the run whose planner's round left no decision
 * @param settling the round's name and the reason it was refused
 * @param settling.what the round's name, for the reason a person reads
 * @param settling.refused the reason the round's decision was refused
 */
function endUndecided(context: PoolContext, entry: Entry, { what, refused }: UndecidedRound): void {
  if (!freshAgentOnce(context, entry, { site: "planner-no-decision", why: `${what} left no usable decision (${refused})` })) end(context, entry, { kind: "needs-human", reason: `${what}: ${refused}` });
}

/**
 * The planner's round for a wait cycle ended `planned` (A11-497): its decision is read, and its round ends as a planning run's does, with its workspace closed and its record written; the run it replaced goes back on the queue with the
 * blocker relation the planner broke. A decision that cannot be taken ends the round with the reason: the board shows it as a failure, as it does the round cap's, and a Retry puts back the run it replaced.
 * @param context the pool the run is on
 * @param entry the planning run of a wait cycle, whose planner's round ended
 */
export function settleCyclePlanner(context: PoolContext, entry: Entry): void {
  const settled = settleCycleRound(context, entry);
  if ("refused" in settled) return end(context, entry, { kind: "needs-human", reason: `the planner's round for a wait cycle: ${settled.refused}` });
  const ends = roundEndsAt(context, entry, { members: [entry], outcomeOf: () => "planned" });
  if (entry.workspace) closeWorkspaceLater(context, entry.workspace);
  forgetRun(context, runPlace(context, entry).name);
  appendOutcomes(context, ends);
  settleInBackground(context, recordCycleDecision(context, entry.ticket.key, settled.decided), settleFailed(entry));
}
