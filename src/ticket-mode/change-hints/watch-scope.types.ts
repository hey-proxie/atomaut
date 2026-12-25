import type { Entry } from "../queue/queue-entries-and-outcomes.ts";

/** A read that names the ticket entry it is for. */
export type WithEntry = Readonly<{ entry: Entry }>;
