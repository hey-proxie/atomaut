// @ts-check
/**
 * The workspace of a run opened and Claude started in it with the prompt the run starts with, and the run recorded as running.
 */

import { closeWorkspaceLater } from "../../pool/pool-close.ts";
import type { PoolContext } from "../../pool/pool-context.types.ts";
import { log, phaseOf, runChoice, runPlace, updateEach } from "../../pool/pool-state.ts";
import type { Entry } from "../../queue/queue-entries-and-outcomes.ts";
import { markRunning } from "../../queue/queue-transitions.ts";
import { runEnvironmentOf } from "../../run-environment/run-environment.ts";
import { withRunTemporaryMade } from "../../run-environment/run-isolation.ts";
import { firstPrompt, reviewPrompt, talkPrompt, workerFlags } from "../../worker-files/worker-files.ts";
import { startAgent } from "../agent-pane-start.ts";
import type { OpenedPane } from "../index.types.ts";
import type { OpenRun, RunStartOptions } from "./open-run.types.ts";

/**
 * Open the run's workspace and start its agent there, and record the run as running: every one of `members`, the tickets that share the one pane (`entry` alone, unless it is
 * a batch's talk session). False when a person stopped it while it started. The one line that says a run started is what `board_log`'s `start` kind reads, and every work, planning, review and batch run is marked running here.
 * @param given the pool, the run being opened and where it opens
 * @param given.ctx the pool
 * @param given.entry the run being opened
 * @param given.folder the folder the run's workspace opens in
 * @param given.dir the run's directory
 * @param given.resume the Claude session to resume, when the run has one
 * @param given.members the runs that share the one pane
 */
export async function didOpenRun({ ctx: context, entry, folder, dir, resume, members = [entry] }: OpenRun): Promise<boolean> {
  const { workspace, pane } = await start(context, entry, { folder, dir, resume });
  if (wasStoppedWhileStarting(context, entry.ticket.key, workspace)) return false;
  updateEach(context, members, (queue, key) => markRunning(queue, key, { workspace, pane }));
  log(`start: ${members.map(({ ticket }) => ticket.key).join(", ")} started in ${workspace}`);
  return true;
}

/**
 * Open the workspace and start Claude in it. Returns the workspace and its pane, or throws with herdr's reason after closing anything it opened. `first` is the prompt Claude starts with when the run's own first
 * prompt is not the one: the resume prompt of a run started again where it was (A11-279). The worker's shell carries its ticket, its branch and the host file, which `ticket:worktree` reads; a batch's run has no one ticket, and makes no worktree.
 * @param context the pool
 * @param entry the run being started
 * @param options where the run's workspace opens and what Claude is started with
 * @param options.folder the folder the workspace opens in
 * @param options.dir the run's directory
 * @param options.resume the Claude session to resume, when the run has one
 * @param options.first the prompt Claude starts with, when it is not the run's first prompt
 */
export async function start(context: PoolContext, entry: Entry, options: RunStartOptions): Promise<OpenedPane> {
  const { folder, dir, resume, first } = options;
  const runId = entry.batch ?? entry.ticket.key;
  const environment = withRunTemporaryMade(context, runEnvironmentOf(context, entry), runId);
  const { model, effort } = runChoice(context, entry);
  const cause = causeOf(entry);
  const prompt = first ?? promptFor(entry, dir, cause);
  return startAgent(context, { ...runPlace(context, entry), folder, dir, runId }, { env: environment, tail: [prompt, ...workerFlags({ name: runId, model, effort, addDirs: [dir], resume, hostFile: context.hostFile })], what: runId });
}

/**
 * Why a run starts, as the review prompt says it: asked, sent back with feedback, given new decisions, or approved.
 * @param entry the run being started
 */
function causeOf(entry: Entry): Parameters<typeof reviewPrompt>[1] {
  if (entry.asked) return "asked";
  if (entry.feedback !== undefined) return "feedback";
  return entry.decisions ? "decisions" : "approved";
}

/**
 * The prompt a run starts with when it has none of its own: the talk prompt of a talk session, else the first prompt of a run or the review prompt of a round. Built only when it is asked for.
 * @param entry the run being started
 * @param directory the run's directory
 * @param cause why a review round starts, as the review prompt says it
 */
function promptFor(entry: Entry, directory: string, cause: Parameters<typeof reviewPrompt>[1]): string {
  if (entry.talk) return talkPrompt(directory);
  return entry.review === undefined ? firstPrompt(directory) : reviewPrompt(directory, cause);
}

/**
 * Whether the run `key` is in was stopped while it was starting. The stop is the person's last word, so the workspace its start raced is closed
 * and the run stays stopped.
 * @param context the pool
 * @param key the ticket key of the run
 * @param workspace the workspace its start raced
 */
export function wasStoppedWhileStarting(context: PoolContext, key: string, workspace: string): boolean {
  if (phaseOf(context, key) === "starting") return false;
  closeWorkspaceLater(context, workspace);
  return true;
}
