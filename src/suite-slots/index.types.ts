/** Writes a line of text, as to standard error or to a test's capture of it. */
export type TextWriter = (text: string) => void;

/** Reads the clock, in milliseconds since the epoch. */
export type Clock = () => number;
