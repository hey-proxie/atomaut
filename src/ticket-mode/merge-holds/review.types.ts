import type { ReviewState } from "../../plugins/contracts/code-host.ts";
import type { followBoard } from "../followed-pulls/fixture.ts";
import type { Hold, ReviewHold } from "./decide.types.ts";

/** A review's hold as the board has it, and the review state it is read against. */
export type ReviewStanding = Readonly<{ state: ReviewState; known: Hold | undefined }>;

/** The review state a review's hold is ended against, and the hold itself. */
export type ReviewEnding = Readonly<{ state: ReviewState; held: ReviewHold }>;

/** The hold a review wants on a pull request, and the record of it as it is now. */
export type ReviewRecording = Readonly<{ wanted: ReviewHold; known: Hold | undefined }>;

/** A test's run of one pull request: the board it drives over the code host's fakes. */
export type Run = Awaited<ReturnType<typeof followBoard>>;

/** A review of a pull request, as a test posts it on the code host's fake. */
export type Review = Run["pull"]["reviews"][number];

/** When a test's review was posted, and by whom (the reviewer by default). */
export type ReviewStamp = Readonly<{ at: number; author?: string }>;

/** What a test's pushed pull request is given: reviews besides the approval, and the merge record it is in. */
export type PushedOptions = Readonly<{ reviews?: Review[]; record?: NonNullable<Run["pull"]["record"]> }>;
