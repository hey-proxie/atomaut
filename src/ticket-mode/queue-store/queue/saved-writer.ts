// @ts-check
/** module: a writer run as an older board or this one wrote it, read as this board holds it. PURE */
import { withoutKeys } from "../../../lib/values/without-keys.ts";
import type { WriterRun, WriterTicket } from "../../queue/queue-entries-and-outcomes.ts";
import { placementOf } from "../../run-filing/writer-placement.ts";
import type { LegacyDraft, LegacyRun } from "../queue.types.ts";

/** The failure an older board's review left, which this board no longer offers: the request is failed, and nothing is created from its drafts. */
export const LEGACY_REVIEW_FAILURE = "this request was left for review by an older board, and the review screen is gone: dismiss it and ask again";
/** The failure of a run an older board was making tickets for: this board files none from drafts, so the tracker is checked before the request is asked again. */
export const LEGACY_CREATING_FAILURE = "the board no longer makes tickets from drafts: check the tracker before you ask again";

/**
 * A writer run as this board reads it (A11-135). The tickets an older board made from its drafts are kept, as made. A run with a draft an older board left
 * for review is failed, so no ticket is made from it. A run an older board was making tickets for is failed too, saying to check the tracker. A grill
 * run `waiting` on its question is running again: its agent is still in its terminal, and its clock starts again, since the grill limit counts from the
 * resume. PURE.
 * @param run the writer run as an older board or this one wrote it
 */
export function writerAsRead(run: LegacyRun): WriterRun {
  const { drafts = [], tickets: filed = [], placement = placementOf(run.form), ...others } = withoutKeys(run, "rejected");
  const rest = { ...others, placement };
  const tickets = ticketsAsRead(filed, drafts);
  if (drafts.some(({ status }) => status === "pending" || status === "discarded")) {
    return { ...rest, phase: "finished", tickets, failure: LEGACY_REVIEW_FAILURE, finishedAt: run.finishedAt ?? run.queuedAt };
  }
  if (run.phase === "creating") return { ...rest, phase: "finished", tickets, ...creatingFailure(drafts), finishedAt: run.finishedAt ?? run.queuedAt };
  if (run.phase === "waiting") return { ...rest, phase: "running", tickets, startedAt: undefined };
  return { ...rest, phase: run.phase, tickets };
}

function ticketsAsRead(filed: readonly WriterTicket[], drafts: readonly LegacyDraft[]): WriterTicket[] {
  const made: WriterTicket[] = [];
  for (const { status, created } of drafts) {
    if (status === "created" && created !== undefined) made.push({ key: created.key, url: created.url, inPick: created.inPick !== false });
  }
  return [...filed.map(writerTicketAsRead), ...made];
}

/** The `saved` ticket a writer run made, as this board holds it: an older queue holds `project: null` for a ticket in none, which is left out. */
const writerTicketAsRead = (saved: WriterTicket): WriterTicket => (saved.project === null ? withoutKeys(saved, "project") : saved);

function creatingFailure(drafts: readonly LegacyDraft[]) {
  return drafts.some(({ status }) => status !== "created") ? { failure: LEGACY_CREATING_FAILURE } : {};
}
