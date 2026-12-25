import type { Answer } from "./answer.types.ts";

/** Receives the answer of a read, once it settles. */
export type AnswerSink = (answer: Answer<string[]>) => void;
