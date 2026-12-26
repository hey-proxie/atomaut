import type { createPool } from "../pool/pool.ts";

/** The pool a board is given once it is made, which the board's own answer route reaches through it. */
export type LazyPool = { pool?: ReturnType<typeof createPool> };

/** An answer given to a parked run: its text, and who gave it when it is named. */
export type AnswerGiven = { answer: string; who?: string };

/** What the answer route says once an answer is written: whether the ticket and the run were told, and the queue. */
export type AnswerWritten = { written: boolean; delivered: boolean; entries: { ticket: { key: string; description: string } }[] };

/** What the queue's entry route says of one run: the ticket, with its description. */
export type OwnEntry = { entry: { ticket: { description: string } } };

/** What the answer route says when herdr would not take an answer: the error, and whether the ticket was written and the run told. */
export type AnswerRefusal = { error: string; written: boolean; delivered: boolean };
