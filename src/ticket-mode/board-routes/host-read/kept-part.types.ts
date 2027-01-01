/** One reading of a part of the host, and when it was read, in ms since the epoch. */
export type Reading<Value> = Readonly<{ value: Value; at: number }>;

/** What a caller of a kept part gets: the newest reading there is, null before the first, whether this call's read finished in time, and why it failed when it did. */
export type Kept<Value> = Readonly<{ reading: Reading<Value> | null; isFresh: boolean; why?: string }>;

/** How long a caller waits for a part, and the clock a reading is dated by, in ms since the epoch. */
export type Bound = Readonly<{ boundMs: number; now: () => number }>;

/** Reads the part itself. */
export type Read<Value> = () => Promise<Value>;

/** Reads the part, within the bound. It never rejects. */
export type KeptRead<Value> = () => Promise<Kept<Value>>;

/** The newest reading there is when it is asked. */
export type LastReading<Value> = () => Reading<Value> | null;

/** Run once a read has ended, either way. */
export type Done = () => void;
