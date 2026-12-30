import type { ReviewBodyLine, ReviewerReply } from "../../../src/plugins/contracts/reviewer.types.ts";

/** What the answer since a standing review is read from: the pull request, its head and the lines written since. */
export type AnsweredSinceOptions = Readonly<{ number: number; head: string; standingAt?: string; body?: readonly ReviewBodyLine[]; decided?: readonly ReviewBodyLine[]; planChanged?: readonly ReviewBodyLine[]; replies: readonly ReviewerReply[] }>;

/** What has been answered since a review: its opening and its check, and the standing review it names. */
export type AnsweredSince = { since: string; check: string; standing: string };

/** The lines written since a review, as the re-review prompt reads them. */
export type ChangedWordsOptions = Readonly<{ body?: readonly ReviewBodyLine[]; decided?: readonly ReviewBodyLine[]; planChanged?: readonly ReviewBodyLine[]; replies: readonly ReviewerReply[] }>;
