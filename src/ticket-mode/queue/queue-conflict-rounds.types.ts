/** The conflict the board starts a round for on one pull request: the commit its base is at (null when not known), and the files the conflict touches when they were listed. */
// eslint-disable-next-line clean-code/ts-no-null-and-undefined -- the queue file keeps files as null where the board's listing failed (pool-base-merge.ts:453) and leaves it out where the step did not list (feedback-rounds.ts:159 reads the undefined of BaseMerge.files)
export type ConflictAt = Readonly<{ base: string | null; files?: readonly string[] | null }>;

/** The conflicts a round answers, by the address of the pull request. */
export type ConflictOn = Readonly<Record<string, ConflictAt>>;

/** A conflict round's feedback: the conflict it answers, and the words to send. */
export type ConflictFeedback = { on: ConflictOn; feedback: string };

/** A pull request a run collides with, when the board saw it, and how many times. */
export type CollisionCount = { url: string; at: ConflictAt; count: number };

/** A pull request a run collides with, and when the board saw it. */
export type CollisionAt = { url: string; at: ConflictAt };

/** A run a pull request collides with: its label, the files they share, and when. */
export type CollidingWith = { label: string; files: string[]; at: number };
