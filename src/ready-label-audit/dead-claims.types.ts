/** The facts `claimsNobodyIsWorking` decides on: whether each row has an open pull request, and the minutes since its newest push, claim and comment. */
export type ClaimActivity = { hasOpenPr: Map<number, boolean>; lastPushMinutes: Map<number, number>; claimedMinutes: Map<number, number>; lastCommentMinutes?: Map<number, number>; };

/** A claim that nobody is working: its row number and title, the session labels that hold it, and the ages of its last push and its claim. */
export type StaleClaim = { number: number; title: string; sessions: string[]; minutes: number | null; claimedMinutesAgo: number | null; };

/** The read of the minutes since each row's newest branch push, from the branches' ages. */
export type BranchAgesRead = { branchAgesOf: (numbers: number[]) => Map<number, number>; };

/** Reads one row's minutes since an event, or null when it cannot be read. */
export type MinuteOf = (number: number) => number | null;

/** The facts a dead-claim line names: the row's number, title, session labels, and the minutes since its last push, when it has a branch. */
export type DeadClaimFacts = { number: number; title: string; sessions: string[]; minutes: number | null; };
