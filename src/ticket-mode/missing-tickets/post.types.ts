/** Where the record is, the clock, and where a line is said. */
export type Guard = Readonly<{ path: string; now: () => number; log: (line: string) => void }>;

/** A write on a ticket, which answers `T` when the tracker takes it. */
export type Write<T> = () => Promise<T>;

/** An error the tracker marks as a ticket it does not have. */
export type TicketMissingFlag = { ticketMissing?: unknown };

/** A post on a ticket a test makes: the ticket's key, and the guard it is made under. */
export type PostOptions = Readonly<{ key?: string; guard?: Guard }>;

/** How a ticket came to count as gone: the refusals counted, the last one, and whether it was because the ticket is archived. */
export type Gone = Readonly<{ refusals: number; error: Error; isArchived: boolean }>;

/** A guarded write, and which of its refusals the record counts. */
export type Attempted<T> = Readonly<{ write: Write<T>; counts: (error: unknown) => error is Error }>;
