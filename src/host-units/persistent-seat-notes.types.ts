import type { readAgents } from "../agents/herdr-agents.ts";

/** The seats a host's roster and herdr name, each read as a list or `null` when it could not be read. */
// eslint-disable-next-line clean-code/ts-no-null-and-undefined -- production leaves `seats` out (session-and-seat-drift.ts persistentSeatDrift, gh-wrapper-and-notes.ts) to have the roster read, and persistent-seat-running.test.ts passes null for a roster that could not be read
export type SeatDependencies = { seats?: string[] | null, agents?: ReturnType<typeof readAgents> };

/** The seats read for the persistent-seat check: the roster's seats and herdr's agents, each `null` when it could not be read. */
export type SeatReading = { seats: string[] | null; agents: ReturnType<typeof readAgents>; };
