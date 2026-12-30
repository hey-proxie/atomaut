/** The state of the exclusion-paragraph filter as it reads each line of a Region. */
export type ExclusionState = { inFence: boolean; inExclusion: boolean; };

/** The state after one line, and whether that line is kept in the Region. */
export type ExclusionStep = { state: ExclusionState; keep: boolean; };

/** A line of a body, with its index and the lines around it. */
export type LineAt = { lines: string[]; index: number; line: string; };
