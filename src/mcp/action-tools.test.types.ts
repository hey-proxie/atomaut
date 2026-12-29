import type { Call } from "./board/fake-board.test.support.types.ts";

/** What a test's call of an action tool answers: its text, whether it is an error, and the calls it sent. */
export type ActRun = Readonly<{ text: string; isError?: boolean; calls: Call[] }>;

/** The parts of a tool's input schema a test reads. */
export type ListedSchema = { properties: Record<string, unknown>; required: readonly string[] };

/** A retry that says what it did with a held plan, and the answer of the tool. */
export type HeldRetryCase = Readonly<{ name: string; retried: object; text: string }>;
