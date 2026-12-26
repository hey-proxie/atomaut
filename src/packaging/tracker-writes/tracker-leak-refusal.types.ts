/** The four octets of a dotted IPv4 address, as the fixtures build one. */
export type Ipv4Octets = { a: number; b: number; c: number; d: number; };

/** A check that runs while the leak patterns are emptied, and returns what it finds. */
export type NeuteredCheck<T> = () => T;

/** Puts the leak patterns back after a check that emptied them. */
export type RestorePatterns = () => void;

/** A generic leak entry whose pattern a check can empty in place. */
export type PatternEntry = { pattern: RegExp; };
