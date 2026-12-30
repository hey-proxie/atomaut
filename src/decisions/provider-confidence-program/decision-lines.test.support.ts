/** The decision-log lines the confidence reading's tests write, in the shape the provider's log writing and answer reading write them. */
import assert from "node:assert/strict";

import type { AnswerLine, ConfidenceReading, ReadingWindow } from "../provider-confidence.types.ts";
import { confidenceReading } from "./confidence-reading.ts";

export const HOUR = 3_600_000;
export const NOW = Date.parse("2026-10-10T08:00:00Z");
export const DAY = 24 * HOUR;

/**
 * An answer the provider gave at or over the floor.
 * @param value the answer the provider gave
 * @param confidence the provider's confidence in it
 */
export const given = (value: string | number, confidence: number): AnswerLine => ({ value, confidence, fellBack: false });
/**
 * An answer the provider gave and the floor replaced: it keeps `asked` and the confidence, which is how it is told from a refusal.
 * @param confidence the provider's confidence, which is under the floor
 * @param floor the floor that held the answer back
 */
export const underFloor = (confidence: number, floor = 0.7): AnswerLine =>
  ({ value: "no", confidence, fellBack: true, asked: "yes", reason: `yes at ${confidence}, under the floor ${floor}` });
/**
 * An answer the provider never gave: a 422, a timeout or a refusal. No confidence, no `asked`.
 * @param reason why the provider gave no answer
 */
export const refused = (reason = "the API answered HTTP 422"): AnswerLine => ({ value: "no", fellBack: true, reason });
export const decision = (use: string, answers: Record<string, AnswerLine>, { at = NOW - HOUR } = {}) =>
  ({ use, id: "row-1", fields: ["title"], questions: Object.keys(answers), answers, via: "jev", fellBack: false, at });
export const readingOf = (lines: readonly unknown[], options: ReadingWindow = {}): ConfidenceReading =>
  confidenceReading(lines, { now: NOW, windowMs: options.windowMs ?? DAY, declaredFloor: options.declaredFloor });
export const rowFor = (reading: ConfidenceReading, question: string) => {
  const row = reading.rows.find((r) => r.use === "model-routing" && r.question === question);
  assert.ok(row, `no row for model-routing/${question}: ${JSON.stringify(reading.rows.map((r) => [r.use, r.question]))}`);
  return row;
};
