// @ts-check
import type { Review } from "../../../plugins/contracts/code-host/review.types.ts";
import type { Look } from "../../reviewer-port/reviewer-memory-file.types.ts";

/** The review an answer is judged against: the review, the look of its head, the standing block, and the session's answers since when. */
export type AnswerAgainst = Readonly<{ answered: Review; look: Look | undefined; block: Review | null; sessionSince?: number }>;

/** The review an edit is judged against: the review and the look of its head. */
export type EditAgainst = Readonly<{ answered: Review; look: Look | undefined }>;
