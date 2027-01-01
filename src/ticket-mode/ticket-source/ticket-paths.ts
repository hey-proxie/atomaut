/**
 * Kept apart from `pool.ts` so `pr-open` can name a ticket's folder without importing the whole pool.
 */
import { join } from "node:path";

import type { TicketSettings } from "../settings/index.types.ts";

/**
 * The folder of a ticket's files, beside its worker's brief and outcome: `<stateDir>/tickets/<key>`.
 * @param settings the settings whose state folder holds the tickets
 * @param key the ticket's key
 */
export const ticketDirectory = (settings: Pick<TicketSettings, "stateDir">, key: string): string => join(settings.stateDir, "tickets", key);

/**
 * The folder a ticket's worker starts in, and makes its worktrees in: `<worktreeRoot>/<key>`.
 * @param settings the settings whose worktree root holds the worktrees
 * @param key the ticket's key
 */
export const ticketFolder = (settings: TicketSettings, key: string): string => join(settings.worktreeRoot, key);

/**
 * The folder a new-ticket request's run keeps its brief, its drafts and its outcome in: `<stateDir>/tickets/writer/<id>`.
 * @param settings the settings whose state folder holds the tickets
 * @param id the new-ticket request's id
 */
export const writerDirectory = (settings: TicketSettings, id: string): string => join(settings.stateDir, "tickets", "writer", id);

/**
 * The folder a new-ticket run starts in, one per run: it reads the repositories and changes none, but its settings file names its own hooks, so runs
 * that share a folder would overwrite each other's (up to three run at once).
 * @param settings the settings whose worktree root holds the run folders
 * @param id the new-ticket request's id
 */
export const writerFolder = (settings: TicketSettings, id: string): string => join(settings.worktreeRoot, "writer", id);
