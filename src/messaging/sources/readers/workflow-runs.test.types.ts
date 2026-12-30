/** One case of a red `main`: when it went red, how long ago that was, the trunk runs, and how many messages the case expects. */
export type RedMainCase = { redSince: number; minutes: number; trunk: unknown[]; expected: number; };
