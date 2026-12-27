/** The newest line of one host's board, and when it was written. */
export type HostLine = Readonly<{ host: string; message: string; at: number }>;

/** One row of the log store's answer: its fields, each a text. */
export type Row = Readonly<Record<string, string>>;

/** A unit of a host, and when something was last said of it, in ms. */
export type UnitAt = Readonly<{ host: string; unit: string; at: number }>;

/** The unit, its host and since when it has been failed, which its own last line is read for. */
export type StoredLineOf = Readonly<{ host: string; unit: string; since: number }>;

/** Which lines of each host's board are asked for: how each starts, as a pattern, how many, and since when. */
export type NewestLines = Readonly<{ start: string; count: number; sinceMs: number }>;
