/** The causes still open to more places after the full ones are settled, and the places left to share among them. */
export type SettledCauses = { open: string[]; spare: number; };

/** The wakes of one cause. */
export type WakesOf = (cause: string) => number;

/** What the last step of `allocate` reads: the quota so far, the wakes per cause, the open causes and the places left to share. */
export type RemainderInput = { quota: Map<string, number>; counts: Map<string, number>; open: string[]; spare: number; };
