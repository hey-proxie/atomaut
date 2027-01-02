// @ts-check
/**
 * The minute's upkeep of the runs' panes while the instance runs: scopes, OOM scores and left processes (HEY-141), and beside them the board's figures.
 */

import { attemptAsync } from "../../../lib/attempt.ts";
import { publishBoardFigures } from "../../board-figures/publish.ts";
import { isParked } from "../../board-view/waits/crashed-blockers.ts";
import { publishLineFigures } from "../../github-line/figures.ts";
import { watchGithubLine } from "../../github-line/watch.ts";
import type { PoolContext } from "../../pool/pool-context.types.ts";
import { log, messageOf, publishPlace, runPlace, writerPlace } from "../../pool/pool-state.ts";
import { underWay } from "../../pool/work-under-way.ts";
import { isLive } from "../../queue/queue-entries-and-outcomes.ts";
import { capPane, raisePanes } from "../../run-scope/cap-pane.ts";
import { endLeftProcesses } from "../../run-scope/end-left-processes.ts";
import { endLeftScopes } from "../../run-scope/end-left-scopes.ts";
import { runUnitName } from "../../run-scope/scope.ts";
import { publishSuiteSlotFigures } from "../../suite-slot-figures/publish.ts";
import { terminalsOf } from "../../terminals/terminals-of.ts";
import { keepTicketProcesses } from "../../ticket-process/pass.ts";
import type { AgentLookup } from "../pool-readopt.types.ts";
import { listedByName, panesIn } from "./herdr-seats.ts";
import type { Seated } from "./run-caps.types.ts";

/**
 * The runs' scopes and OOM scores, checked again while the instance of `context` runs (HEY-141): a herdr that restarted gave its restored panes new shells outside every scope, and the panes that are no run's have
 * herdr's own score. Each run herdr lists with a pane is put in its scope when it is not, a reviewer too, whose peaks are learnt from its scope (HEY-143), and every pane is raised to a run's score, and the scopes a finished run left are ended (`end-left-scopes.ts`, HEY-244). The tickets' own
 * processes are looked after first (HEY-261), since that needs no answer of herdr's.
 * The board's figures (HEY-338) and those of the suite slots (HEY-506) are sent on this minute too, with or without run scopes, and beside the caps, so a slow store delays none.
 * @param context the pool whose herdr agents are read
 */
export async function keepRunsCapped(context: PoolContext): Promise<void> {
  watchGithubLineBeside(context);
  await Promise.all([publishBoardFigures(context), publishSuiteSlotFigures(context), publishLineFigures(context), capRuns(context)]);
}

/** Read the line for GitHub's jobs of `context` in the background (HEY-690), so that a slow host delays no cap. */
function watchGithubLineBeside(context: PoolContext): void {
  void underWay(context, "the watch on the line for GitHub's jobs", watchOrSay(context));
}

/** {@link watchGithubLine} on `context`, which says a failure and never rejects. */
async function watchOrSay(context: PoolContext): Promise<void> {
  const watched = await attemptAsync(() => watchGithubLine(context));
  if (!watched.ok) log(`the line for GitHub's jobs could not be watched: ${messageOf(watched.error)}`);
}

/**
 * The caps and clean-ups of {@link keepRunsCapped} on `context`, which a board with no run scopes has none of.
 * @param context the pool whose herdr agents are read
 */
async function capRuns(context: PoolContext): Promise<void> {
  if (context.deps.runScopes === undefined) return;
  await keepTicketProcesses(context);
  const listed = await listedByName(context);
  if (listed === null) return;
  await capListed(context, panesIn(listed));
  await raisePanes(context);
  await endLeftScopes(context);
  await endLeftProcesses(context);
}

/** A run that may have a pane: the name herdr lists it under, the unit its scope is named after, and what the log calls it. */

/**
 * Scope each run of `context` that `withPane` says herdr still lists with a pane, as one started now is (HEY-141): a run open before this release is moved without its pane or herdr being restarted, and one already in its scope has an earlier release's memory cap lifted (HEY-143).
 * @param context the pool whose runs are capped
 * @param withPane the lookup of each run's pane
 */
export async function capListed(context: PoolContext, withPane: AgentLookup): Promise<void> {
  const runs = new Map(seatedRuns(context).map((run) => [run.name, run]));
  for (const { name, runId, label } of runs.values()) {
    const workspace = withPane(name)?.workspace;
    if (workspace !== undefined) await capPane(context, { label, unit: runUnitName(runId), pane: terminalsOf(context).paneOf(workspace) });
  }
}

/**
 * Every run the board of `context` holds that may still have a pane: live and parked ticket runs, the publish run, the new-ticket runs, and the reviewers by their seats' labels.
 * @param context the pool whose runs are listed
 */
function seatedRuns(context: PoolContext): Seated[] {
  const { entries, publish, writers = [] } = context.store.get();
  const tickets = entries.filter((entry) => isLive(entry) || isParked(entry)).map((entry) => {
    const runId = entry.batch ?? entry.ticket.key;
    return { name: runPlace(context, entry).name, runId, label: runId };
  });
  const boardRun = (name: string, label: string): Seated => ({ name, runId: name, label });
  const reviewers = [...(context.deps.reviewerHeads?.keys() ?? [])].map((label) => boardRun(label, "the reviewer"));
  return [...tickets, ...(publish === undefined ? [] : [boardRun(publishPlace(context, publish).name, "the publish run")]), ...writers.map((run) => boardRun(writerPlace(context, run).name, "the new-ticket run")), ...reviewers];
}
