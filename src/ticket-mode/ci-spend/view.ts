// module: a run's CI as the page is sent it (A11-261) -- the run's and the ticket's figures and where the ticket stands against its budget -- PURE
//
// COMPUTED ON THE SERVER, from the runs the board holds, so the page is sent a few numbers per run and not every workflow run of every branch (`Queue.ciSpend` is not sent). The line the card shows is worded from this by `board-view/ci-note.ts`.
import type { CiView } from "../board-view/ci-note.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import { budgetState } from "./budget.ts";
import { hasRun } from "./store.ts";
import { runFiguresOf, ticketFiguresOf } from "./total.ts";

/** When the run's CI count begins: its first start, or, for a run that started before the board recorded one, the time of its latest start. A run that has not started has none, so nothing is yet its own. */
export const ciSinceOf = (entry: Pick<Entry, "ciSince" | "startedAt">): number => entry.ciSince ?? entry.startedAt ?? Number.POSITIVE_INFINITY;

/** The run's CI for the page, or undefined for a ticket the board has read no workflow run of (nothing has run, or its code host reads none). `budget` is the one the board applies, 0 for none. An advisory ticket is never `held`, since the board holds no run of it. PURE. */
export function ciViewOf(queue: Queue, entry: Entry, budget: number): CiView | undefined {
  const record = queue.ciSpend?.[entry.ticket.key];
  if (record === undefined || !hasRun(record)) return undefined;
  const ticket = ticketFiguresOf(record);
  const state = budgetState(ticket.weighted, budget);
  const advisory = record.advisory === true;
  return { run: runFiguresOf(record, ciSinceOf(entry)), ticket, budget, state: advisory && state === "held" ? "over" : state };
}
