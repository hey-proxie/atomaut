/** What {@link homeSeatSession} reads: the environment, and a file reader. A test gives both. */
export type SeatSessionSeams = { env?: Record<string, string | undefined>; read?: (path: string) => string };
/** Reads a file as text, given its path. */
export type HostFileReader = (path: string) => string;
/** A parsed host file that has a tickets section. */
export type HostFileWithTickets = { tickets: Record<string, unknown> };

/** A parsed host file that may name its state directory. */
export type HostFileWithStateDirectory = { stateDir?: unknown };
