/** Reads one named flag from the command line, or undefined when it was not given. */
export type FlagReader = (name: string) => string | undefined;
