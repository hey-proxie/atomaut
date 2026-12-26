/** A clock: the time now, in milliseconds. */
export type Clock = () => number;

/** A random pick: an index below `n`. */
export type RandomPick = (count: number) => number;

/** A code the board holds, with when it expires and how many wrong guesses it has had. */
export type LiveCode = { code: string; expires: number; tries: number };

/** A place that holds the live code: `get` reads it and `set` replaces it. */
export type LiveCell = Readonly<{ get: () => LiveCode | null; set: (next: LiveCode | null) => void }>;

/** A person reads the code in a terminal and types it into the browser, so the board's key never travels in a URL. */
export type Pairing = Readonly<{
  /** Makes a new code, which replaces any code still live, and returns it as a person reads it: `ABCD-EFGH`. */
  mint: () => string;
  /**
   * Whether `given` is the live code. A match uses the code up. Case, spaces and dashes in `given` do not matter.
   * Five wrong guesses burn the code, so a process on this machine cannot walk the code space: eight characters from an alphabet of 30 is about 6.6e11 codes, and a guesser gets five.
   * @param given what the person typed
   */
  redeem: (given: unknown) => boolean;
}>;
