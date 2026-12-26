/** Which rows are held for budget: `until` is when row `number` may be asked again (`null` when it is not held), `hold` records a deferral. */
export type Deferral = { until: (number: number) => number | null, hold: (number: number, untilMs: number) => void };

/** Reads and writes the deferral file's text; a seam for a test. */
export type DeferralFileIo = { read: (path: string) => string; write: (path: string, text: string) => void };

/** The deferrals held in memory, keyed by `<repo>#<number>`, with the hold that records one. */
export type DeferralStore = { load: () => Record<string, number>; hold: (key: string, untilMs: number) => void };

/** The options of `fileDeferral`: the file, the repository whose deferrals these are, and the file seam. */
export type FileDeferralOptions = { path?: string; repository?: string; io?: DeferralFileIo };

/** Where a deferral file is: a function that gives its path. */
export type LocationOf = () => string;

/** Reads a deferral file's text. */
export type TextReader = () => string;

/** Writes a deferral file. */
export type Writer = () => void;
