/** What a stubbed `process.exit` and `console.error` recorded while a check ran. */
export type Captured = { exits: (string | number | null | undefined)[], errors: string[] };

/** The part of a check that runs while the output is captured. */
export type CapturedBody = (captured: Captured) => void;
