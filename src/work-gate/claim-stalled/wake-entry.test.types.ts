/** One argv the wake sends to row-claim, with the place it was sent from. */
export type ArgvRecord = { from: string; args: string[]; };

/** The options a release takes in the test: the answer it was given, and whether the spare is kept. */
export type ReleaseOptions = { answer?: string; spare?: boolean; };

/** A claim-stall test record: the worktree, branch, the session it came from, and when it was recorded. */
export type StallRecord = { worktree: string; branch: string; from: string; at: number; why: string; dirty: number; unpushed: number; };
