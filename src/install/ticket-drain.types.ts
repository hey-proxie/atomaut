import type { readAgents } from "../agents/herdr-agents.ts";
import type { Queue } from "../ticket-mode/queue/queue-entries-and-outcomes.ts";

/** Each read is null when it cannot be made. */
export type TicketReads = Readonly<{ queue: () => Queue | null; agents: () => ReturnType<typeof readAgents> }>;
