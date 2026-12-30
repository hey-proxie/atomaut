// @ts-check
/** What a run's brief is written from: its ticket as it is now, the ticket it is part of, and the notes this machine adds. */
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import type { Ticket } from "../../../plugins/contracts/tracker-records.types.ts";
import { replacedThisStart } from "../../outside-calls/fallback-once.ts";
import type { PoolContext } from "../../pool/pool-context.types.ts";
import { findingsOf } from "../../pool-ticket-text/pool-ticket-text/blocker-findings.ts";
import type { Entry } from "../../queue/queue-entries-and-outcomes.ts";
import { doesResumeStoppedSession } from "../../queue/waits/queue-blocker-wait.ts";
import { ticketReadOf } from "../../ticket-source/ticket-read.ts";
import type { ParentTicket } from "../../worker-files/worker-files.ts";
import { clearedRunFolder } from "./run-folder.ts";
import { sessionToResume } from "./session-resume.ts";
import { ticketNow } from "./ticket-now.ts";

/**
 * The text this brief is written from, and the findings of the blockers' merged pull requests the run has learned from (A11-167). The work pull requests
 * of this ticket held when they were closed without merging, which the board listed (A11-249), are accounted for by the plan and the pull request. A run the
 * board stopped resumes its own Claude session, whatever kind of run it was: on the new version after an update (A11-169), or once the tickets its worker
 * waited on are done (A11-272).
 * @param context The pool context.
 * @param entry The run's queue entry.
 */
export async function gatherRun(context: PoolContext, entry: Entry) {
  const ticket = await ticketNow(context, entry.ticket);
  const read = ticketReadOf(ticket, context.now());
  const findings = findingsOf(entry);
  const { dir: directory, folder, closed: isClosed } = await clearedRunFolder(context, ticket);
  const attachments = await context.source.download(ticket, directory);
  const parent = await parentOf(context, ticket, directory);
  const notes = notesFile(context.settings.brief, "tickets.brief");
  const replaced = replacedThisStart(entry);
  const resume = doesResumeStoppedSession(entry) ? sessionToResume(context, entry) : undefined;
  return { ticket, read, findings, dir: directory, folder, closed: isClosed, attachments, parent, notes, connectors: context.settings.connectors, replaced, resume };
}

/**
 * The ticket this one is part of, with its files in `<dir>/parent`, or `null`. A child's binding decisions are often in its parent's plan. A run queued before tickets carried a parent has none recorded.
 * @param context The pool context.
 * @param ticket The ticket the run is for.
 * @param directory The run's folder.
 */
export async function parentOf(context: PoolContext, ticket: Ticket, directory: string): Promise<ParentTicket | null> {
  const { source } = context;
  if (!ticket.parent) return null;
  const parent = await source.read(ticket.parent);
  if (parent === null) return null;
  const parentDirectory = join(directory, "parent");
  mkdirSync(parentDirectory, { recursive: true });
  return { ticket: parent, attachments: await source.download(parent, parentDirectory) };
}

/**
 * A notes file the host file names (`tickets.brief`, `tickets.review`), read for each run so an edit reaches the next worker. Throws naming the
 * setting when it cannot be read.
 * @param path The file's path.
 * @param setting The setting that names the file.
 */
export function notesFile(path: string | null, setting: string): string | undefined {
  if (path === null) return undefined;
  return readNotesFile(path, setting);
}

function readNotesFile(path: string, setting: string): string {
  try {
    return readFileSync(path, "utf8");
  } catch {
    throw new Error(`${setting} names ${path}, which cannot be read`);
  }
}
