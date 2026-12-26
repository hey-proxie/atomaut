import type { readAgents } from "../agents/herdr-agents.ts";

/** The seats a host's roster and herdr name, each read as a list or `null` when it could not be read. */
export type SeatDependencies = { seats?: string[] | null, agents?: ReturnType<typeof readAgents> };

/** The seats read for the persistent-seat check: the roster's seats and herdr's agents, each `null` when it could not be read. */
export type SeatReading = { seats: string[] | null; agents: ReturnType<typeof readAgents>; };
