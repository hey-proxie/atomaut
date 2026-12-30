import type { readAgents } from "../../agents/herdr-agents.ts";
import type { Unreadable } from "../../lib/unreadable.types.ts";

/** The seats a host's roster and herdr name: the roster's read as a list, or as the failure when it could not be read. */
export type SeatDependencies = { seats?: string[] | Unreadable, agents?: ReturnType<typeof readAgents> };

/** The seats read for the persistent-seat check: the roster's seats, or the failure, and herdr's agents, `null` when herdr could not be asked. */
export type SeatReading = { seats: string[] | Unreadable; agents: ReturnType<typeof readAgents>; };
