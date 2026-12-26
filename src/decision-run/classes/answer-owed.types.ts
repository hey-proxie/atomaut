import type { ItemRef } from "../../ticket-port/port.ts";

/** What `buildQuestion` learned about an order, for `actionsFor`: the row it reads, whether its flag is held, and whether its text asks for a ruling. */
export type OwedReading = Readonly<{ ref: ItemRef | null; flagHeld: boolean; ruling: boolean }>;

/** The flag and the state a question's text is built from, and whether the question is forced to `escalate`. */
export type QuestionState = { flag: string | null; flagHeld: boolean; forced: boolean };

/** The answer a run gives, before its shape is checked against what the class permits. */
export type OwedAnswer = { answer?: unknown; text?: unknown; session?: unknown };

/** The row an answer is owed on: its item, and the `answer-owed:` flag held on it. */
export type OwedRow = { item: ItemRef; flag: `answer-owed:${string}` };

/** The inputs of an `answered` action: the row, its flag, and the text of the answer. */
export type AnsweredCall = { item: ItemRef; flag: `answer-owed:${string}`; text: string };

/** The inputs of a `relabel` action: the session the answer names, the row, its flag, and the text of the answer. */
export type RelabelCall = { session: unknown; flag: `answer-owed:${string}`; item: ItemRef; text: string };
