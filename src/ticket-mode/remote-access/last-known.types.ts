/** A good answer and when it was read, as an ISO time. The page keeps the time and draws none (the boards show no age). */
export type Remembered = Readonly<{ value: unknown; readAt: string }>;

/** The last known answers of the remotes: what is kept for each answer, and what is read back. */
export type LastKnown = Readonly<{
  /** Keep `answer.value` as the last good answer of `connection`, reached as `identity`, to `answer.path` (its `/api` path with any query). */
  remember: (connection: string, identity: string, answer: { path: string; value: unknown }) => void;
  /** The last good answer of `connection` reached as `identity` to `path`, or undefined when none was read. */
  recall: (connection: string, identity: string, path: string) => Remembered | undefined;
}>;

/** A remembered answer with the machine it was read from. */
export type Held = Remembered & Readonly<{ identity: string }>;

/** The answers of one connection, by path. */
export type Entries = Map<string, Held>;

/** The clock and the write gap the last known answers use. */
export type LastKnownOptions = Readonly<{ now?: () => number; writeGapMs?: number }>;
