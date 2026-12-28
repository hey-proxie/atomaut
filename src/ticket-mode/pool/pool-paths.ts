// @ts-check

import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import type { TicketSettings } from "../settings/index.types.ts";

/**
 * Where a batch's planning run keeps its brief, its outcome and its plan folder. A ticket's own files stay in its {@link ticketDir}.
 *
 * @param settings the ticket settings, which hold the state folder
 * @param batch the batch's name
 */
export const batchDirectory = (settings: TicketSettings, batch: string): string => join(settings.stateDir, "tickets", "batches", batch);

/**
 * The folder a batch's planning run starts in, among the person's repositories as a ticket's is.
 *
 * @param settings the ticket settings, which hold the worktree root
 * @param batch the batch's name
 */
export const batchFolder = (settings: TicketSettings, batch: string): string => join(settings.worktreeRoot, batch);

/**
 * Where a publish run keeps its brief, its outcome and the links to what it posted.
 *
 * @param settings the ticket settings, which hold the state folder
 * @param id the publish run's id
 */
export const publishDirectory = (settings: TicketSettings, id: string): string => join(settings.stateDir, "tickets", "publish", id);

/**
 * The folder every publish run starts in, one at a time: it reads no repository.
 *
 * @param settings the ticket settings, which hold the worktree root
 */
export const publishFolder = (settings: TicketSettings): string => join(settings.worktreeRoot, "publish");

/**
 * The repositories a worker has made worktrees in: the folder's directories that hold a git worktree.
 *
 * @param folder the folder whose directories are looked at
 */
export function worktreesIn(folder: string): string[] {
  if (!existsSync(folder)) return [];
  return readdirSync(folder, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && existsSync(join(folder, entry.name, ".git")))
    .map((entry) => entry.name)
    .toSorted(compareCodeUnits);
}
