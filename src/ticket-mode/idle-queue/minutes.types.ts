import type { Entry } from "../queue/queue-entries-and-outcomes.ts";

/** How a test board is made: its slot count, and the phase of each run that holds one. */
export type BoardOptions = { max?: number; phases?: Record<string, Entry["phase"]> };
