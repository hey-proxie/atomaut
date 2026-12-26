/** The types of closing-rows.ts. */

/** A `#n` or `owner/repo#n` a pull request body's `Closes` lines name: the repository is absent for a bare one. */
export type ClosingReference = { repo: string | undefined; number: number; };

/** A row a pull request closes, with the key of the tracker it is in. */
export type TrackerRow = { key: string; row: number; };

/** A row, keyed by its tracker's key when it is not the project's own. */
export type KeyedRow = { key?: string; row: number; };
