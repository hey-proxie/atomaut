/** What is wrong with one pull request: `sig` names the head and the kinds, so the same trouble is told once; `changes` is whether a review asks for changes at the head (the kind an hour of waiting turns into Needs you); `line` is the words. */
export type PullTrouble = Readonly<{ sig: string; changes: boolean; line: string }>;

/** How a pull request's trouble is read: whether its review is the wait itself. */
export type TroubleOptions = { reviewIsTheWait?: boolean };

/** The kinds of trouble a pull request has: changes asked for, failing checks, and a conflict. */
export type TroubleKinds = { changes: boolean; failing: readonly string[]; conflicting: boolean };
