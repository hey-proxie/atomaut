import type { Answerer, Source } from "../decisions/auto-answer.types.ts";
import type { Question } from "./never.types.ts";

/** What the model is told: its rules, then the question and its sources. Each kind of question has its own (HEY-622). */
export type Prompt = (question: string, sources: readonly Source[]) => string;

/** A question to answer: what the never list reads, the rules of its kind, the label of the source an answer must cite (null when any it was given will do), and the answerer, its model and the confidence it must reach. */
export type Asking = Question & Readonly<{ prompt: Prompt; evidence: string | null; ask: Answerer; model: string; threshold: number }>;
