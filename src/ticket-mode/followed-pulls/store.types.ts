import type { QueueWatch } from "./queue-removal.types.ts";

/** What an item says of a followed pull request: its words, since when (ms) they have stood at this head, what to do when that is not what every other cause asks, and `isWaiting` when nothing waits on a person, so it is only watched (HEY-369). */
export type FollowedProblem = Readonly<{ words: string; since: number; act?: string; isWaiting?: true }>;

/**
 * What the last look found: the pull request's `head` and `state` in one line, the `problem` that waits on a person (null when none), the head a review was `asked` at (null before the first), and, for a start the reviewer refused, the
 * time (ms) before which it is not asked again (`retryAt`), with the `refusal`.
 * `askedBody` is the digest of the body a re-review of a blocked head was last asked for (HEY-363); a refused re-review keeps the digest it was asked for as `refused.body`.
 * `queue` is what the board keeps of the merge queue's removals (HEY-361); a record kept before it has none.
 */
export type FollowedLook = Readonly<{ head: string; state: string; problem: FollowedProblem | null; asked: string | null; askedBody?: string; refused: Readonly<{ head: string; words: string; retryAt: number; body?: string }> | null; queue?: QueueWatch }>;

/** One followed pull request: its address, since when (ms), and its last look, null before the first. */
export type FollowedPull = Readonly<{ url: string; since: number; look: FollowedLook | null }>;
