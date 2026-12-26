import type { FollowedLine } from "../../ticket-mode/followed-pulls/words.types.ts";

/** What the board answers to a follow or a stop: the sentence the tool gives back. */
export type FollowAnswer = Readonly<{ said: string }>;

/** What the board answers to a read of the followed pull requests. */
export type FollowedPullsAnswer = Readonly<{ pulls: readonly FollowedLine[] }>;
