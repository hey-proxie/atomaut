/**
 * Types of `answers.ts`.
 */
import type { Judgement } from "./triage.types.ts";

/** How one field of an answer is checked. */
export type FieldRule = Readonly<{ check: (value: unknown) => boolean; isOptional?: boolean }>;

/** The judgements an answer gave, and how many of its entries were refused. */
export type JudgeAnswer = Readonly<{ judgements: readonly Judgement[]; refused: number }>;
