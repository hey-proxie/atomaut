/** A tracker a declaration file names: its key, the repository it is in, and the board it reads from. */
export type TrackerDeclaration = { key: string; repo: string; board: { owner: string; number: number } };

/** Puts back what a test changed for its own run. */
export type Restore = () => void;

/** The declaration file: the trackers it declares. */
export type DeclarationFile = { tracker: TrackerDeclaration[] };

/** A row a close reads: its number and its labels. */
export type LabelledRow = { number: number; labels: string[]; };

/** A session still owing an answer on a row. */
export type OwedAnswer = { number: number; session: string; };

/** A row a `Closes: none` names as its own, and the reason it is left open. */
export type LeftoverRow = { number: number; reason: string; };
