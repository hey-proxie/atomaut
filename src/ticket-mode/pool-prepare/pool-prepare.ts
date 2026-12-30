// @ts-check
/**
 * A run's files, written before its agent starts: its brief, its refusals and connectors, and its settings file.
 */

import { join } from "node:path";

import type { PoolContext } from "../pool/pool-context.types.ts";
import { runPlace, update } from "../pool/pool-state.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import { isPlannersRound } from "../queue/rounds/queue-decisions.ts";
import { recordBriefed, recordPlannerRead } from "../queue/ticket-reads/queue-ticket-text.ts";
import { addProcessesSection } from "../ticket-process/brief-section.ts";
import { BRIEF_FILE } from "../worker-files/worker-files.ts";
import type { PreparedRun, RunFolders } from "./pool-prepare.types.ts";
import { batchTickets, writeBatchBrief } from "./pool-prepare/batch-brief.ts";
import { gatherRun } from "./pool-prepare/gather-run.ts";
import { recordPluginCopies } from "./pool-prepare/plugin-installs.ts";
import { writeBrief } from "./pool-prepare/round-brief.ts";
import { writeRunFiles } from "./pool-prepare/run-files.ts";
import { clearRunDirectory } from "./pool-prepare/run-folder.ts";

/**
 * The ticket's folder, its brief, its copy of this machine's refusals and its settings file. The folder sits among the person's repositories
 * (under `worktreeRoot`), so the worker starts with the workspace's own `CLAUDE.md` around it, and it is no repository itself: the worker makes
 * its worktrees inside it with `ticket:worktree` once it has decided where the work lands. A fresh agent the board put in place of a stuck one (A11-490) resumes no session, not the run's nor the folder's last one, and its brief or its planner's feedback says why. Throws, with the reason, when any of it cannot be made, and before making any of it when a plugin the worker needs would not load in that folder.
 * @param context The pool context.
 * @param entry The run's queue entry.
 */
export async function prepare(context: PoolContext, entry: Entry): Promise<PreparedRun> {
  const run = await gatherRun(context, entry);
  const resume = await writeBrief(context, entry, run);
  addProcessesSection(join(run.dir, BRIEF_FILE), run.dir, { key: run.ticket.key, now: context.now() });
  update(context, (queue) => (isPlannersRound(entry) ? recordPlannerRead(queue, run.ticket.key, run.read) : recordBriefed(queue, [run.ticket.key], run.read)));
  await writeRunFiles(context, entry, { folder: run.folder, dir: run.dir });
  recordPluginCopies(context, [entry.ticket.key], run.folder);
  return { folder: run.folder, dir: run.dir, ...(resume && { resume }) };
}

/**
 * A batch's run folder, its brief and its files, for the tickets in `members`, the first of which is in the batch. Each ticket's files are
 * downloaded into its own {@link ticketDir}, as a run of its own would have them. Throws, with the reason, when any of it cannot be made.
 * @param context The pool context.
 */
export async function prepareBatch(context: PoolContext, members: readonly Entry[]): Promise<RunFolders> {
  const { settings } = context;
  const [lead] = members;
  const { dir: directory, folder } = runPlace(context, lead);
  if (settings.planner === null) throw new Error("this machine names no planner");
  clearRunDirectory(context, folder, directory);
  const tickets = await batchTickets(context, members);
  await writeBatchBrief({ context, members, tickets, dir: directory, planner: settings.planner });
  await writeRunFiles(context, lead, { folder, dir: directory });
  recordPluginCopies(context, members.map((member) => member.ticket.key), folder);
  return { folder, dir: directory };
}
