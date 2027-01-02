// @ts-check
/** The brief of the one round a run starts as: a planner's, a review's or a worker's. */
import { writeFileSync } from "node:fs";
import { join } from "node:path";

import { heldClaims } from "../../board-view/file-holds/overlap-hold.ts";
import { listedOpenPulls } from "../../board-view/pull-requests/listed-pulls.ts";
import type { PoolContext } from "../../pool/pool-context.types.ts";
import { isPlanning, update } from "../../pool/pool-state.ts";
import { writeDecisionsMark } from "../../pool-ticket-text/pool-decisions-change.ts";
import type { Entry } from "../../queue/queue-entries-and-outcomes.ts";
import { isCapPlanner } from "../../queue/rounds/queue-cap.ts";
import { recordFindingsGiven } from "../../queue/ticket-reads/queue-ticket-text.ts";
import { siblingSection } from "../../sibling-results/brief.ts";
import { BRIEF_FILE, REVIEW_FILE } from "../../worker-files/worker-files.ts";
import { emptyPlanDirectory, writeCapPlanBrief, writeCycleBrief, writeStandoffPlanBrief } from "../planner-round-briefs.ts";
import type { GatheredRun, PlannerRoundGiven } from "../pool-prepare.types.ts";
import { notesFile } from "./gather-run.ts";
import { writeClaimsGiven,writeFindingsGiven } from "./plan-given.ts";
import { plannerBrief } from "./planner-brief.ts";
import { reviewBrief } from "./review-brief.ts";
import { isStandoffPlanner } from "./run-kinds.ts";
import { sessionToResume } from "./session-resume.ts";
import { workerBrief } from "./worker-brief.ts";

/**
 * Writes the brief of the round the run starts as, and returns the Claude session the run resumes. A planner's round for a wait cycle of blockers alone
 * (A11-497), for a run at the board's round cap (A11-343) and for a stand-off (A11-290) is a planner of its own and resumes no session. The planner's round
 * for a run at the round cap is a planner and not the worker resumed.
 * @param context The pool context.
 * @param entry The run's queue entry.
 * @param run The run as gatherRun read it.
 */
export async function writeBrief(context: PoolContext, entry: Entry, run: GatheredRun): Promise<string | undefined> {
  if (entry.cycleRound !== undefined) {
    writeCycleBrief(context, entry.cycleRound, run);
    return undefined;
  }
  if (entry.review !== undefined && isCapPlanner(entry)) return capRoundBrief(context, entry, run);
  if (entry.review !== undefined && isStandoffPlanner(entry)) return standoffRoundBrief(context, entry, run);
  if (entry.review !== undefined) return reviewRound(context, entry, run);
  if (isPlanning(context, entry) && context.settings.planner) await plannerRound({ context, entry, run, planner: context.settings.planner });
  else await workerRound(context, entry, run);
  return run.resume;
}

async function reviewRound(context: PoolContext, entry: Entry, run: GatheredRun): Promise<string | undefined> {
  const { dir: directory, read, replaced } = run;
  const resumed = replaced === undefined ? sessionToResume(context, entry) : undefined;
  const reviewNotes = notesFile(context.settings.review, "tickets.review");
  writeFileSync(join(directory, BRIEF_FILE), reviewBrief(context, entry, { run, resumed: resumed !== undefined, reviewNotes }));
  await writeDecisionsMark(context, entry, { dir: directory, text: { briefed: entry.briefedAgainst, read } });
  writeFileSync(join(directory, REVIEW_FILE), `${JSON.stringify(listedOpenPulls(entry))}\n`);
  return resumed;
}

async function capRoundBrief(context: PoolContext, entry: Entry, run: GatheredRun): Promise<undefined> {
  await writeCapPlanBrief(context, entry, run);
  writeFileSync(join(run.dir, REVIEW_FILE), `${JSON.stringify(entry.review)}\n`);
  return undefined;
}

async function standoffRoundBrief(context: PoolContext, entry: Entry, run: GatheredRun): Promise<undefined> {
  await writeStandoffPlanBrief(context, entry, run);
  writeFileSync(join(run.dir, REVIEW_FILE), `${JSON.stringify(entry.review)}\n`);
  return undefined;
}

async function plannerRound({ context, entry, run, planner }: PlannerRoundGiven): Promise<void> {
  const { ticket, dir: directory, findings } = run;
  const planDirectory = emptyPlanDirectory(directory);
  const claims = heldClaims(context.store.get().entries, [entry]);
  const siblings = await siblingSection(context.settings.stateDir, ticket, { directory });
  const brief = await plannerBrief(context, entry, { run, planner, planDir: planDirectory, claims });
  writeFileSync(join(directory, BRIEF_FILE), `${brief}${siblings?.text ?? ""}`);
  writeClaimsGiven(directory, claims);
  const urls = findings.map(({ url }) => url);
  writeFindingsGiven(directory, [{ key: ticket.key, planDir: planDirectory, urls, ...(siblings !== null && { siblings: siblings.shown }) }]);
  update(context, (queue) => recordFindingsGiven(queue, ticket.key, urls));
}

/**
 * The review of the worker's local diff before its pull request opens (A11-440) is asked for only on a machine that turns it on.
 * @param context The pool context.
 * @param entry The run's queue entry.
 * @param run The run as gatherRun read it.
 */
async function workerRound(context: PoolContext, entry: Entry, run: GatheredRun): Promise<void> {
  writeFileSync(join(run.dir, BRIEF_FILE), await workerBrief(context, entry, run));
}
