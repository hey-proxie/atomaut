import type { Answerer } from "../decisions/auto-answer.types.ts";
import type { Question } from "./never.types.ts";

/** A question to answer: what the never list reads, and the answerer, its model and the confidence it must reach. */
export type Asking = Question & Readonly<{ ask: Answerer; model: string; threshold: number }>;
