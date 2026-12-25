/**
 * Types of `command-line.ts`: the options and words a command line is taken into, the two runs a `compare` or a `bar` names, and the writer a refusal is said through.
 */

/** The options and the words a command line is taken into. */
export type Taken = { options: Map<string, string>; words: string[] };

/** The set and the two runs a `compare` or a `bar` names. */
export type TwoRuns = { name: string; refs: [string, string] };

/** Writes a text to where a refusal is said. */
export type LineWriter = (text: string) => void;
