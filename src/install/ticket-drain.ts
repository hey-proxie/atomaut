// @ts-check
/**
 * What of ticket mode holds a drained kernel reboot (HEY-344): the board's live runs, from its queue, and any agent mid-turn in the tickets herdr session, which is what sees a reviewer (not in the queue).
 * The `agent-org-run-*.scope` units are not read: a scope outlives its run while a detached process is left in it. A read that fails HOLDS: unknown is not idle.
 */
import { readAgents } from "../agents/herdr-agents.ts";
import { liveRunsOf } from "../ticket-mode/queue/live-runs.ts";
import type { Queue } from "../ticket-mode/queue/queue-entries-and-outcomes.ts";
import { hostSettings, readQueue } from "./instance-queue.ts";

/** Each read is null when it cannot be made. */
export type TicketReads = Readonly<{ queue: () => Queue | null; agents: () => ReturnType<typeof readAgents> }>;

export const LIVE_TICKET_READS: TicketReads = {
  queue: () => readQueue(),
  agents: () => {
    const settings = hostSettings();
    return settings === null ? null : readAgents(undefined, { session: settings.herdrSession });
  },
};

/**
 * One line for each thing that holds, none when ticket mode is idle.
 * @param reads the queue and the tickets session's listing
 * @param ignoreSeats the agents not counted as mid-turn
 */
export function ticketHolds(reads: TicketReads, ignoreSeats: readonly string[] = []): string[] {
  const queue = reads.queue();
  const agents = reads.agents();
  const runs = queue === null ? ["NOT READ: the board's queue"] : liveRunsOf(queue).map(({ run, phase }) => `live run ${run} (${phase})`);
  const turns = agents === null ? ["NOT READ: herdr's listing of the tickets session"]
    : agents.filter(({ status, label }) => status === "working" && !ignoreSeats.includes(label)).map(({ label }) => `ticket agent ${label} is mid-turn`);
  return [...runs, ...turns];
}
