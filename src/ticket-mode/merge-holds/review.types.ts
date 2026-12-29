import type { ReviewState } from "../../plugins/contracts/code-host/review.types.ts";
import type { Hold, ReviewHold } from "./decide.types.ts";

/** A review's hold as the board has it, and the review state it is read against. */
export type ReviewStanding = Readonly<{ state: ReviewState; known: Hold | undefined }>;

/** The review state a review's hold is ended against, and the hold itself. */
export type ReviewEnding = Readonly<{ state: ReviewState; held: ReviewHold }>;

/** The hold a review wants on a pull request, and the record of it as it is now. */
export type ReviewRecording = Readonly<{ wanted: ReviewHold; known: Hold | undefined }>;

/** When a test's review was posted, and by whom (the reviewer by default). */
export type ReviewStamp = Readonly<{ at: number; author?: string }>;
