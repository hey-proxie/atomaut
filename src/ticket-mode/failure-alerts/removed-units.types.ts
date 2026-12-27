/** What the filter is asked with: the store's address (null for none), the time, and the board that the one line is said once for. */
export type Ask = Readonly<{ logs: string | null; now: number; board: object }>;

/** What the filter is asked with once the store's address is known. */
export type KnownStoreAsk = Ask & { logs: string };

/** A unit, by its host and its name, either of which may be left out. */
export type UnitKey = Readonly<{ host?: string; unit?: string }>;

/** A stand-in server a test closes after it has run. */
export type ClosableServer = { close: () => void };

/** A line of the stand-in log store: a unit's host, its name, and the time it was logged at. */
export type RemovalLine = Readonly<{ host: string; unit: string; at: string }>;

/** The rows a stand-in log store answers with: the removals and the last failures it holds. */
export type StoreRows = { removed?: readonly RemovalLine[]; failed?: readonly RemovalLine[]; said?: readonly SaidLine[] };

/** A line of a host's board as the stand-in log store holds it. */
export type SaidLine = Readonly<{ host: string; at: string; message: string }>;

/** The address a stand-in server listens on, as Node reports it. */
export type ListenPort = { port: number };
