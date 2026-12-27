/** The headers a test's stub answers the wrapper's probe with. */
export type RefusingHostInput = { headers: string };

/** A step a test runs, with nothing to give back. */
export type RunStep = () => void;

/** The pacing variables of one clock check: the seed, and the variables the wrapper runs with. */
export type StartsAfterOptions = { seed?: string; extra?: Record<string, string> };

/** One call through the wrapper, resolved with its exit code. */
export type OneCall = () => Promise<number | null>;
