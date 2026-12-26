import type { SCORE_LEVEL_DATA } from "../routes/engineer-route-program.ts";
/** One question as the request sends it: its type, its instructions, and its criteria, which the API checks as structure. */
export type SentQuestion = { type: string; instructions: string; criteria: any };

/** The questions of the request the provider was sent, by name. */
export type PostedQuestions = { questions: Record<string, SentQuestion>; sent: unknown };

/** The request body as the provider was sent it, read for its questions. */
export type SentQuestionsBody = { questions: Record<string, SentQuestion> };

/** One option of a choice as it was sent: what it is, what it is not for, and its examples. */
export type SentOption = { what: string; not_for: string; examples: string[] };

/** The request as it was sent, read for its state. */
export type SentRequest = { state: object };

/** One score level as the data has it: its summary, its signals, and its examples. */
export type ScoreLevelData = (typeof SCORE_LEVEL_DATA)[number];

/** One example of a score level as the data has it: the row, the size of the merge that settled it, and what it changed. */
export type ScoreExampleData = ScoreLevelData["examples"][number];
