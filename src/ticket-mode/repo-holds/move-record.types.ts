import type { Entry } from "../queue/queue-entries-and-outcomes.ts";

/** What the owning board filed for a ticket, and the steps done here since. */
export type Refiled = NonNullable<Entry["refiled"]>;

/** The moves under way, by the ticket's key here. */
export type Records = Readonly<Record<string, Refiled>>;
