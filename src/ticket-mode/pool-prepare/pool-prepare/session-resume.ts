// @ts-check
/**
 * The Claude session a talk session or a review round resumes.
 */

import type { PoolContext } from "../../pool/pool-context.types.ts";
import { runPlace } from "../../pool/pool-state.ts";
import { findFolderSession, findTranscript } from "../../pool/pool-transcripts.ts";
import type { Entry } from "../../queue/queue-entries-and-outcomes.ts";
import { ticketFolder } from "../../ticket-source/ticket-paths.ts";

/**
 * The Claude session a talk session resumes: the one its run ended in, while its transcript is still there, or else the newest one Claude Code kept for the
 * folder the run's agent started in, which for a batch's run is the batch's folder. Undefined when there is none.
 * @param context The pool context.
 * @param entry The run's queue entry.
 */
export function talkSession(context: PoolContext, entry: Entry): string | undefined {
  const { transcripts } = context;
  if (entry.session !== undefined && findTranscript(transcripts, entry.session) !== null) return entry.session;
  return findFolderSession(transcripts, runPlace(context, entry).folder) ?? undefined;
}

/**
 * The Claude session a review run resumes: the one its last run ended in, while its transcript is still there, or else the newest one Claude
 * Code kept for the ticket's folder. Undefined when there is none, and the review run starts a fresh worker.
 * @param context The pool context.
 * @param entry The run's queue entry.
 */
export function sessionToResume(context: PoolContext, entry: Entry): string | undefined {
  const { settings, transcripts } = context;
  if (entry.session !== undefined && findTranscript(transcripts, entry.session) !== null) return entry.session;
  return findFolderSession(transcripts, ticketFolder(settings, entry.ticket.key)) ?? undefined;
}
