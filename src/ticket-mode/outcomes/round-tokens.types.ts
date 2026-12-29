import type { TranscriptUsage } from "./jsonl-records.types.ts";
/** A transcript line's usage record, as the reader reads it: its type, its time and the API message it carries. */
export type UsageRecord = { type?: string; timestamp?: string; message?: { id?: string; model?: string; usage?: TranscriptUsage } };

/** A transcript's text, or why it could not be read. */
export type TranscriptText = Readonly<{ text: string }> | Readonly<{ unreadable: string }>;

/** The input and output of a run's tokens, as its Properties show them. */
export type InputOutput = Readonly<{ input: number; output: number }>;

/** One assistant record's usage and model, as the tests of the transcript reader write it; the model is the default when it is not named. */
export type RecordedUsage = { usage: Record<string, number>; model?: string };
