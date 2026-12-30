/** How a check ends: resolved, rejected, or cut off by its deadline. */
export type Settlement = "resolved" | "rejected" | "timed-out";

/** One condition a check asserts, with the name of what it asserts. */
export type ConformanceCondition = { condition: boolean; };

/** An action a check awaits, which may reject. */
export type CheckAction = () => Promise<unknown>;
