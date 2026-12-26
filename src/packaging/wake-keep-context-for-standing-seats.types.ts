/** One scenario, run through BOTH callers: what the window was done to, what was typed. */
export type Scenario = { name: string; ago: number | null; tokens: number | null; action: string };

/** A call whose printed output is captured. */
export type OutputCall = () => unknown;

/** Puts the real stdout and stderr writers back. */
export type RestoreOutput = () => void;
