/** What `planned-again.test.ts` changes of the run it leaves with two plans: its queue entry's fields (`over`) and the machine's ticket settings (`tickets`). */
export type LeftRun = Readonly<{ over?: Readonly<Record<string, unknown>>; tickets?: Readonly<Record<string, unknown>> }>;

/** What the download of `planned-again-readers.test.ts` reads of a ticket. */
export type TicketKey = Readonly<{ key: string }>;
