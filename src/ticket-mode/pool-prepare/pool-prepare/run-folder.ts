// @ts-check
/** A run's folders, made ready for a round with nothing left of an earlier run in them. */
import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";

import type { Ticket } from "../../../plugins/contracts/tracker-records.types.ts";
import { closedWorkOf } from "../../brief-text/closed-work-account.ts";
import type { PoolContext } from "../../pool/pool-context.types.ts";
import { keepingStackBase, STACK_BASE_FILE } from "../../stacked-pulls/stack-rebase/stack-base-file.ts";
import { ticketDirectory, ticketFolder } from "../../ticket-source/ticket-paths.ts";
import { EARLIER_RUN_FILES } from "./earlier-run-files.ts";
import { refuseUnloadablePlugins } from "./plugin-installs.ts";

/** The folders of a round of `ticket`, cleared of the earlier run's files, and the work pull requests it closed. A stacked base is kept while the ticket's folder, as `context` names it, holds its worktree (HEY-567). */
export async function clearedRunFolder(context: PoolContext, ticket: Ticket) {
  const { settings } = context;
  const directory = ticketDirectory(settings, ticket.key);
  const isClosed = closedWorkOf(directory);
  const folder = ticketFolder(settings, ticket.key);
  await keepingStackBase(join(directory, STACK_BASE_FILE), folder, () => clearRunDirectory(context, folder, directory));
  return { dir: directory, folder, closed: isClosed };
}

/**
 * Make a run's folder ready, with nothing left of an earlier run in it. Throws, before making any of it, when a plugin the worker needs would
 * not load in the folder its agent starts in, or a plugin's declared contract does not match the host's keys.
 * A worker without its plugins runs without the skills and guards its brief counts on, so it is not started at all. Nor is one whose plugin declares a
 * contract this machine does not meet: the Settings page reads the same rows. An earlier run's outcome and stop count would end this run before it began,
 * and an earlier review or publish run's mark would lift a refusal for it. The files of an earlier run's pre-PR review log (A11-86) are not this run's either, nor is its stacked branch
 * (A11-116), nor are the pull requests and paths its planning brief and retries recorded (A11-207, A11-212), the count of
 * After-merge refusals sent back to its planner (A11-288), or the one send-back of a refused outcome (A11-489).
 * @param context The pool context.
 * @param folder The run's agent folder.
 * @param directory The run's folder.
 */
export function clearRunDirectory(context: PoolContext, folder: string, directory: string): void {
  refuseUnloadablePlugins(context, folder);
  mkdirSync(directory, { recursive: true });
  for (const file of EARLIER_RUN_FILES) {
    rmSync(join(directory, file), { force: true });
  }
}
