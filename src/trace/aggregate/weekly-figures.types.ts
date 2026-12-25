/** A row of a week, known by its row number. */
export type NumberedRow = { row: number; };

/** One standing session's overhead line, with its turns and dollars, and the part of them that were on rows. */
export type OverheadSessionFigures = { session: any; turns: any; dollars: any; onRows: { turns: any; dollars: any; }; };

/** A session, known by its name. */
export type SessionNamed = { session: string; };

/** An entry known by an id that is not yet typed. */
export type IdEntry = { id: any; };

/** An entry known by a string id. */
export type StringIdEntry = { id: string; };

/** An entry with a token count. */
export type TokenEntry = { tokens: any; };

/** A row of a week, known by its row number, which is not yet typed. */
export type AnyRowEntry = { row: any; };

/** A row whose wake count differs, with the store's count and wakes-per-row's. */
export type WakeDifferenceEntry = { row: any; store: any; wakesPerRow: any; };

/** A row whose wakes-per-row count is known. */
export type WakeRowEntry = { row: any; wakesPerRow: any; };
