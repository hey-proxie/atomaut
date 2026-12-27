import type { Question, QuestionStanding } from "../decisions/answered-question.types.ts";
import type { Look } from "../reviewer-port/reviewer-memory-file.types.ts";

/** A question at a head of a pull request, and whether a re-review of the head is live. */
export type AnsweredQuestionAt = Readonly<{ url: string; head: string; question: Question; isLive: boolean }>;

/** A question with the look of its head, when it has one. */
export type LookedQuestion = AnsweredQuestionAt & Readonly<{ look: Look | undefined }>;

/** The look of the head `key`, and where its question stands. */
export type JudgedLook = Readonly<{ key: string; look: Look; standing: QuestionStanding }>;
