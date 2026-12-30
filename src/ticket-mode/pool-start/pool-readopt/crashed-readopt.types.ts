import type { ListedAgent } from "../../../agents/herdr-agents.ts";

/** The agents still working and the names already taken, against which a crashed run is readopted. */
export type CrashedRunReadopt = { working: ReadonlyMap<string, ListedAgent>; taken: Set<string> };
