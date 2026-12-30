/** A line's start and the text repeated after it, to the line's length. */
export type Start = readonly [prefix: string, repeated: string];

/** A call whose time is taken. */
export type Run = () => void;
