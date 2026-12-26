import type { readAgents } from "../agents/herdr-agents.ts";

/** A roster reader: it returns the seats, and throws when the roster cannot be read. */
export type RosterReader = () => string[];

/** The seats a host's roster and herdr name: the roster's reader, and herdr's listing. */
export type SeatDependencies = { seats?: RosterReader, agents?: ReturnType<typeof readAgents> };

/** The seats read for the persistent-seat check: the roster's seats and herdr's agents, each `null` when it could not be read. */
export type SeatReading = { seats: string[] | null; agents: ReturnType<typeof readAgents>; };
