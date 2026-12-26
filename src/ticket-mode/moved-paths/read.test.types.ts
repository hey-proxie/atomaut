import type { Entry } from "../queue/queue-entries-and-outcomes.ts";

/** What a case changes of the run and the settings before the read. */
export type Change = Readonly<{ entry?: Partial<Entry>; settings?: Readonly<{ planner: null }> }>;
