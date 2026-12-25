/** The environment variables a Codex home is read from. */
export type Environment = Readonly<Record<string, string | undefined>>;

/** The setting and the time a reading of the review limits is taken with. */
export type ReviewLimitsGiven = { fallback: boolean; now: number };

/** Whether Claude Code is set to review while Codex is spent. */
export type ReviewSetting = { fallback: boolean };

/** An answer kept for a while: the answer, and the time it was read at (epoch ms). */
export type KeptAnswer<T> = { at: number; answer: Promise<T> };

/** A read whose answer is kept: it reads the answer afresh when asked. */
export type KeptRead<T> = () => Promise<T>;

/** The clock a kept answer is aged by, in epoch ms. */
export type Clock = () => number;
