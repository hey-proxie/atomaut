import type { Json } from "../board-routes/local-http.types.ts";
import type { Queue, WorkingNote } from "../queue/queue-entries-and-outcomes.ts";

/** One answer: the run's ticket, the ask as it was listed, the `at` of the working note it was given for, what the session saw, when the board recorded it, when the worker was told it (null untold, absent on an older board's record), and the escalation id the ask named, "" when it named none (absent on an older board's record), which the answerer's replay bars it on (HEY-52). */
// eslint-disable-next-line clean-code/ts-no-null-and-undefined -- answers files written before HEY-405 (a36e4aa3b) have no toldAt, and session-answers.ts writes null for an untold answer
export type AnswerRecord = Readonly<{ key: string; ask: string; at: number; result: string; answeredAt: number; toldAt?: number | null; escalation?: string }>;

/** What the answers file holds. */
export type AnswersFile = Readonly<{ answers: readonly AnswerRecord[] }>;

/** What the answers file holds before it is checked: its answers are not yet known to be records. */
export type UnvalidatedAnswersFile = { answers?: unknown };

/** Reads what the session answered to one ask, or null for none. */
export type AskResultReader = (ask: string) => string | null;

/** One declaration of an ask: the ask, the `at` of the working note that declared it, and when the run first started. */
export type Declaration = Readonly<{ ask: string; at: number; since: number }>;

/** A run waiting on one ask of the session: the ticket it is named by, every ticket of the run (a batch has several), where it is, its pull requests, the ask, when the worker declared it, when the run first started, and the escalation id the wait names (A11-460), absent when it names none. */
export type WaitingRun = Readonly<{ key: string; keys: readonly string[]; url: string; pullRequests: readonly string[]; ask: string; at: number; since: number; escalation?: string }>;

/** The tickets of a run and when it first started. */
export type RunTickets = Readonly<{ keys: readonly string[]; since: number }>;

/** What the answer route needs of the board: where its state is, its clock and its queue. */
export type SessionAnswersBoard = Readonly<{ stateDir: string; now: () => number; queue: () => Queue }>;

/** The method, path and parsed body of a request to the answer route. */
export type SessionAnswerRequest = Readonly<{ method: string; path: string; body: Json }>;

/** What recording one answer needs: the board, the run's ticket, the ask, its working note and the result. */
export type RecordAnswerCall = Readonly<{ board: SessionAnswersBoard; key: string; ask: string; note: WorkingNote; result: string }>;

/** What a repeated answer to an ask already answered needs: the run's ticket, its working note and the result posted again. */
export type RepeatedAnswerCall = Readonly<{ key: string; note: WorkingNote; result: string }>;

/** The ask and the result the session gave for it, as a request names them. */
export type AskAnswer = { ask: string; result: string };

/** Where a run is, to the session that answered it: it waits now, it is at work, or its worker was already told this result. */
export type RunAtAnswer = "waiting" | "at-work" | "told";

/** The body of an answer's reply: where the run is. */
export type AnswerReply = Readonly<{ run: RunAtAnswer }>;

/** The body of a refused request: the sentence that says why. */
export type ErrorBody = { error: string };
