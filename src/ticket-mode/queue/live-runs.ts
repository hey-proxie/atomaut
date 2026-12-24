// @ts-check
import { type Entry, isLive, LIVE, type Phase, type Queue, writerLive, type WriterPhase } from "./queue-entries-and-outcomes.ts";

/** A live run, named for a person: a ticket's key (a batch by its tickets' keys), the publish run, or a writer run by its id, with its phase. */
export type LiveRun = Readonly<{ run: string; phase: Phase | WriterPhase }>;

/**
 * How many runs are live, by {@link liveRunsOf}'s rule. `atomaut update` reads it to leave the instance alone while a worker is mid-turn. PURE.
 *
 * @param queue the board's queue, whose runs are counted
 */
export const liveRunCount = (queue: Queue): number => liveRunsOf(queue).length;

/**
 * The runs that are live (starting or running), each once: a batch's tickets are one run, the publish run counts while it is under way, and so does each writer run, whatever its mode. `atomaut mcp`'s
 * `restart_board` reads it to refuse a restart under a live run. Both readers count these runs alike, so they never disagree on what is live. PURE.
 *
 * @param queue the board's queue, whose entries, publish run and writer runs are counted
 */
export function liveRunsOf(queue: Queue): LiveRun[] {
  const tickets = liveTicketRunsOf(queue);
  const publish = queue.publish !== undefined && LIVE.has(queue.publish.phase) ? [{ run: `publish ${queue.publish.id}`, phase: queue.publish.phase }] : [];
  const writers = (queue.writers ?? []).filter(writerLive).map((writer) => ({ run: `writer ${writer.id}`, phase: writer.phase }));
  return [...tickets.values(), ...publish, ...writers];
}

function liveTicketRunsOf(queue: Queue): Map<string, LiveRun> {
  const tickets = new Map<string, LiveRun>();
  for (const entry of queue.entries.filter(isLive)) addTicketRun(tickets, entry);
  return tickets;
}

function addTicketRun(tickets: Map<string, LiveRun>, entry: Entry): void {
  const id = entry.batch === undefined ? `ticket:${entry.ticket.key}` : `batch:${entry.batch}`;
  const held = tickets.get(id);
  tickets.set(id, { run: held === undefined ? entry.ticket.key : `${held.run}+${entry.ticket.key}`, phase: held?.phase ?? entry.phase });
}
