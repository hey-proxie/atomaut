import type { Judgment, StopIo } from "./stop-types.types.ts";

export type RoundPull = { head?: unknown; body?: unknown };

/** What a decision file's stop is asked for: what is missing, how the file is written, what refuses its text, and which outcome the planner writes again after it. */
export type DecisionFileCall = Readonly<{ missing: string; hint: string; judge: (text: string) => string | null; ends?: "reviewed" | "planned" }>;

/** A decision file's check as it is run: its path, the io it is read with, the judge of its text, and the ask it is refused with. */
export type JudgedDecision = Readonly<{ file: string; io: StopIo; judge: (text: string) => string | null; ask: (why: string) => Judgment }>;

/** The pulls a planner's round began with, as the round file has them, or why that file could not be read. */
export type RoundPulls = { pulls: Record<string, RoundPull> } | { problem: string };
