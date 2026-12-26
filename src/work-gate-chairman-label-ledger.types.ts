/** An open row as these tests build it: its number, title, labels and body. */
export type FixtureRow = { number: number; title: string; labels: { name: string }[]; body: string };

/** Who labelled a row, one login per line, oldest first; it may throw. */
export type HistoryReader = (number: number) => string;

/** A test body that is given the temporary directory it may write to. */
export type DirectoryBody<T> = (directory: string) => T;

/** The inputs of one tick: the temporary state directory, the history reader and the minutes past the first tick. */
export type TickInputs = { directory: string; run: HistoryReader; minutes: number };

/** An order the tick makes about a label that is not the chairman's, as the tests read it. */
export type IgnoredOrder = { session: unknown; causeKey: string; prompt: string };
