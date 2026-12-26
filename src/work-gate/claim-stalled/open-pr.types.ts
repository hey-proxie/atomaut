/** Whether a holder is idle, as a wait decision reports it. */
export type IdleFlag = { idle?: boolean };

/** A holder's entry in the stall memory: when it was nudged, how many times, and since when it was idle. */
export type HolderEntry = { nudgedAt?: number; nudges?: number; idleSince?: number };

/** A holder's nudge memory: when it was nudged. */
export type NudgedEntry = { nudgedAt: number };

/** The count of nudges a holder's entry keeps. */
export type NudgeCount = { nudges?: number };
