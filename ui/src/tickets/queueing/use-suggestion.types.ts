import type { SuggestionView } from "../../api/types.ts";

/** One suggestion: the model and effort, its first-pass rate, sample size, kind and reason. */
export type Suggestion = NonNullable<SuggestionView["suggestion"]>;

/** What the footer shows of the suggestion: the suggestion, or null for none, and the instance's sentence when its outcome log could not be read. */
export type SuggestionState = Readonly<{ suggestion: Suggestion | null; refusal: string | null }>;

/** The answer to the keys last asked for, kept with those keys so a stale answer is never shown. */
export type Answered = SuggestionState & Readonly<{ asked: string }>;

/** Stores the answer that came back for the keys asked. */
export type SetAnswered = (answered: Answered) => void;
