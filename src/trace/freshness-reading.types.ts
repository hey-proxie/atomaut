/** A message the ingest is owed a turn for: a turn-producing line of the transcript `transcript` (the key the store's turn carries) at `at`. */
export type Owed = { transcript: string; at: number };

/** The freshness of the store: its newest turn and how old it is, whether a session is working, the messages still owed a turn, and whether it is stale. */
export type Freshness = { newestTurnAt: number | null; ageMs: number | null; working: boolean; unmet: Owed[]; stale: boolean };
