// @ts-check
/**
 * The brief of a review round, from what was gathered for the run.
 */

import { openPulls } from "../../board-view/view-types-and-filters.ts";
import { boardRecordsOf } from "../../decisions/board-records.ts";
import type { PoolContext } from "../../pool/pool-context.types.ts";
import type { Entry } from "../../queue/queue-entries-and-outcomes.ts";
import { reviewBriefText } from "../../worker-files/worker-files.ts";
import { toolCommandOf } from "../pool-pin.ts";
import type { ReviewBriefGiven } from "./review-brief.types.ts";

/**
 * The brief of a review round.
 * @param context The pool context.
 * @param entry The run's queue entry.
 * @param given The run as it was gathered, whether it resumes its session, and the machine's review notes.
 * @param given.run The run as gatherRun read it.
 * @param given.resumed Whether the run resumes a Claude session.
 * @param given.reviewNotes The notes `tickets.review` names.
 */
export function reviewBrief(context: PoolContext, entry: Entry, { run, resumed, reviewNotes }: ReviewBriefGiven): string {
  const { settings } = context;
  const { ticket, folder, dir: directory, notes, connectors, read, replaced } = run;
  const boardRecords = boardRecordsOf(context.store.get(), ticket.key);
  return reviewBriefText({ ticket, folder, ticketDir: directory, toolCommand: toolCommandOf(context), prs: openPulls(entry), notes, reviewNotes,
    connectors, resumed, feedback: entry.feedback, asked: entry.asked === true, decisions: entry.decisions === true, standoff: entry.standoff?.stage === "worker", conflict: entry.conflict, prReview: settings.prReview ?? undefined, read, previous: entry.briefedAgainst, held: entry.ciHold?.reason ?? entry.ciTold, released: entry.stoppedForBlocker?.released, replaced, boardRecords });
}
