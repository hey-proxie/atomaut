/**
 * One turn's spend, in the shape both products can be read into. `cacheRead` AND `cacheWrite` STAY SEPARATE because they bill differently and in opposite directions: a read is the discount, a write is the premium paid to get it. Summing them into one "cache" number would hide exactly the trade the two-minute tick is making. `at` IS THE FULL INSTANT, `day` ITS OWN FIRST TEN CHARACTERS -- kept apart because a day string is all `main`'s reporting ever needed until #2710 asked a finer question: whether a call fell inside a row's own claim window, which a same-day session claiming two rows cannot answer from `day` alone.
 */
export type Turn = { session: string, model: string, day: string, at: number, fresh: number, cacheRead: number, cacheWrite: number, output: number, thinking: number };

/** Where the transcripts are read from: the Claude projects folder and the Codex sessions folder. */
export type Roots = Readonly<{ claudeRoot: string; codexRoot: string }>;

/** The totals of the turns under one key: the turn count, and the tokens of each kind. */
export type TurnTotals = { turns: number; fresh: number; cacheRead: number; cacheWrite: number; output: number; thinking: number; };

/** Reads the turns of a transcript's text. */
export type TurnsOfText = (text: string) => Turn[];

/** Reads one transcript record as a Turn, or `null` when it is not one; `seen` holds the ids already counted in the file. */
export type TurnReader = (record: TranscriptRecord, seen: Set<string>) => Turn | null;

/** The counts of one call, by the product's own field names. */
export type UsageFields = Readonly<Record<string, unknown>>;

/** One line of a transcript, as far as either product's reader looks: `payload` is codex's, `message` and `requestId` are claude's. */
export type TranscriptRecord = {
  type?: unknown; timestamp?: unknown; requestId?: unknown;
  payload?: { response_id?: unknown; turn_id?: unknown; usage?: UsageFields };
  message?: { id?: unknown; model?: unknown; usage?: UsageFields & { output_tokens_details?: UsageFields } };
};

/** The key a turn is grouped under. */
export type TurnKey = (turn: Turn) => string;
