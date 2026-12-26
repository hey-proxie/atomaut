/** How the tracker behaves: what it does with the nth attach (from 1) of ticket `key`, and whether it can edit a ticket's text. */
export type Tracking = Readonly<{ attempt?: (attempt: number, key: string) => void; writable?: boolean }>;

/** How a planning test is set up: its tracker behaviour, and whether the planner runs in a batch. */
export type PlannedOptions = Tracking & { batch?: boolean };

/** The part of a ticket a test tracker writes: its new description. */
export type TicketTextUpdate = { description?: string };
