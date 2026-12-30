import type { Question } from "../decisions/decision-provider.types.ts";
import type { SPEC_REVIEW_LABEL, SPEC_REVIEW_WAKE } from "./spec-review.ts";

/** The score question the review asks the provider about a spec. */
export type ScoreQuestion = Extract<Question, { type: "score" }>;

/** The provider's answer to the score question: its value, and whether that value is the fallback rather than a reading. */
export type ScoreAnswer = { value: string | number; fellBack: boolean };

/** Asks the provider the score question about a spec's text, and answers with its score or null when it was not asked. */
export type ScoreAsker = (question: ScoreQuestion, specText: string) => Promise<ScoreAnswer | null>;

/** What the review says of a spec: no warning with its reason, or a warning with the label, the wake and the score. */
export type ReviewVerdict = { warn: false; reason: string } | { warn: true; reason: string; label: typeof SPEC_REVIEW_LABEL; wake: typeof SPEC_REVIEW_WAKE; score: number };
