/** A cycle the gate is still holding, and since when. */
export interface StandingCycle {
  since: number;
}

/** A cycle the gate stopped reading, with its minutes and the time it was read. */
export interface BrokenCycle {
  minutes: number;
  at: number;
}

/** The cycles a deadlock record holds: the standing ones and the broken ones. */
export interface DeadlockRecordOptions {
  standing?: StandingCycle[];
  broken?: BrokenCycle[];
}
