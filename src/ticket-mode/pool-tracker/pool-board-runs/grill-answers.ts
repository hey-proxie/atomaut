// @ts-check
/**
 * A Grill run's answers written under the text of the ticket it grilled, once the ticket and the answers are checked (A11-134).
 */

import type { Ticket } from "../../../plugins/contracts/tracker-records.types.ts";
import { withoutBoardRecords } from "../../decisions/board-records.ts";
import type { PoolContext } from "../../pool/pool-context.types.ts";
import { isWriterAgentRunning, messageOf, update } from "../../pool/pool-state.ts";
import type { WriterRun } from "../../queue/queue-entries-and-outcomes.ts";
import { writerEnded } from "../../queue-store/queue.ts";
import { DECISIONS_FILE } from "../../run-filing/writer.ts";
import { settledDescription } from "../../ticket-source/open-decisions.ts";
import { closeWriter } from "./close-writer.ts";
import type { GrillAnswers } from "./grill-answers.types.ts";

/**
 * The ticket as the tracker holds it now: its value, null when it does not hold it, or the sentence that says why it cannot be read.
 * @param context the pool
 * @param key the ticket's key
 */
export async function readFreshTicket(context: PoolContext, key: string): Promise<Ticket | string | null> {
  try {
    return await context.source.read(key);
  } catch (error) {
    return `${key} could not be read from the tracker: ${messageOf(error).split("\n", 1)[0]}`;
  }
}

/**
 * Ends a Grill whose ticket needs no answer: the run ends with no tickets, and nothing is written.
 * @param context the pool
 * @param run the Grill run
 */
export function endGrillSettled(context: PoolContext, run: WriterRun): void {
  const { now } = context;
  if (!isWriterAgentRunning(context, run.id)) return;
  closeWriter(context, run);
  update(context, (queue) => writerEnded(queue, run.id, { ended: { tickets: [] }, now: now() }));
}

/**
 * Writes the Grill's answers under the ticket's old text, once the answers and the ticket are checked, and ends the run with no tickets.
 * @param context the pool
 * @param run the Grill run
 * @param writing the ticket, what it still needs and the answers written
 * @param writing.key the ticket the Grill started from
 * @param writing.fresh the ticket as the tracker holds it now
 * @param writing.needed the sections the ticket still needs
 * @param writing.answers the Grill's answers, as read
 * @param writing.end ends the run failed, for the reason given
 */
export async function writeGrillAnswers(context: PoolContext, run: WriterRun, { key, fresh, needed, answers, end }: GrillAnswers): Promise<void> {
  const { now, source } = context;
  const missing = needed.filter((section) => !new RegExp(String.raw`^## ${section}\s*$`, "m").test(answers));
  if (missing.length > 0) return end(context, run, `${DECISIONS_FILE} has no ${missing.map((section) => `## ${section}`).join(" or ")} section, which ${key} still needs`);
  if (!isStillGrilledText(context, run.id, fresh.description)) return end(context, run, `${key} changed while it was grilled, so nothing was written: Grill it again`);
  if (source.updateTicketText === undefined) return end(context, run, `this tracker cannot edit ${key}'s text`);
  if (!isWriterAgentRunning(context, run.id)) return;
  await source.updateTicketText(key, { description: settledDescription(fresh.description, answers) });
  closeWriter(context, run);
  update(context, (queue) => writerEnded(queue, run.id, { ended: { tickets: [] }, now: now() }));
}

/** Whether `description` is still the text the Grill `id` started from, the board's own entries aside. `context` is the pool: its record is read now, since one may have been written while the ticket was read. */
function isStillGrilledText(context: PoolContext, id: string, description: string): boolean {
  const run = context.store.get().writers?.find((writer) => writer.id === id);
  return run?.startedFrom !== undefined && withoutBoardRecords(description, run.boardRecords) === withoutBoardRecords(run.startedFrom, run.boardRecords);
}
