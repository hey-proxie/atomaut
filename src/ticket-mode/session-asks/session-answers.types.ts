import type { Json } from "../board-routes/local-http.types.ts";
import type { Queue, WorkingNote } from "../queue/queue-entries-and-outcomes.ts";

/** One answer: the run's ticket, the ask as it was listed, the `at` of the working note it was given for, what the session saw, and when the board recorded it. An answer belongs to one declaration: a later declaration of the same words waits for its own answer. */
export type AnswerRecord = Readonly<{ key: string; ask: string; at: number; result: string; answeredAt: number }>;

/** What the answers file holds. */
export type AnswersFile = Readonly<{ answers: readonly AnswerRecord[] }>;

/** What the answers file holds before it is checked: its answers are not yet known to be records. */
export type UnvalidatedAnswersFile = { answers?: unknown };

/** Reads what the session answered to one ask, or null for none. */
export type AskResultReader = (ask: string) => string | null;

/** One ask as it was declared, with the `at` of the working note that declared it. */
export type DeclaredAsk = Readonly<{ ask: string; at: number }>;

/** A run waiting on one ask of the session: the ticket it is named by, every ticket of the run (a batch has several), where it is, its pull requests, the ask, when the worker declared it, and the escalation id the wait names (A11-460), absent when it names none. */
export type WaitingRun = Readonly<{ key: string; keys: readonly string[]; url: string; pullRequests: readonly string[]; ask: string; at: number; escalation?: string }>;

/** What the answer route needs of the board: where its state is, its clock and its queue. */
export type SessionAnswersBoard = Readonly<{ stateDir: string; now: () => number; queue: () => Queue }>;

/** The method, path and parsed body of a request to the answer route. */
export type SessionAnswerRequest = Readonly<{ method: string; path: string; body: Json }>;

/** What recording one answer needs: the board, the run's ticket, the ask, its working note and the result. */
export type RecordAnswerCall = Readonly<{ board: SessionAnswersBoard; key: string; ask: string; note: WorkingNote; result: string }>;

/** The ask and the result that a request to the answer route names. */
export type AskAnswer = { ask: string; result: string };

/** The body of a refused request: the sentence that says why. */
export type ErrorBody = { error: string };
