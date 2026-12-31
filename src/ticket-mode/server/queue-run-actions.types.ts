import type { Json } from "../board-routes/local-http.types.ts";
import type { Board } from "./board-types.types.ts";

/** A person's answer to the run waiting on them, and who gave it. */
export type Reply = { answer: string; who?: string };

/** The pool's answer function, which writes a person's answer into the run's ticket and sends it on. */
export type AnswerFunction = NonNullable<Board["pool"]["answer"]>;

/** What one queued run's action is given: the board, the run's verb and key, and the request's body. */
export type QueueActionGiven = Readonly<{ board: Board; verb: string; key: string; body: Json }>;

/** What a person's Remove is given: the board, the run's key and the request's body. */
export type RemoveGiven = Readonly<{ board: Board; key: string; body: Json }>;

/** A step that is awaited and says nothing of what it answers. */
export type RunAct = () => Promise<void>;

/** What a queued run's change is given: the board, the verb, the key and the request's body. */
export type QueueMutationGiven = QueueActionGiven;

/** What a person's override of the overlap wait is given: the board and the run's key. */
export type OverrideGiven = Readonly<{ board: Board; key: string }>;

/** What one verb does to the run it is given. */
export type QueueMutation = (given: OverrideGiven & Readonly<{ body: Json }>) => Promise<void> | void;

/** What a person's answer to a run is given: the board, the pool's answer, the run's key and the answer. */
export type AnswerGiven = Readonly<{ board: Board; answer: AnswerFunction; key: string; reply: Reply }>;

/** A day of the interventions tally, as its date. */
export type DayDate = { date: string };

/** A day of the interventions tally, as its total. */
export type DayTotal = { total: number };

/** A test that flaked, with its count of flakes. */
export type FlakeCount = { test: string; count: number };

/** What start-anyway answers: the run it started, by its past sentence. */
export type StartedAnswer = { startedAnyway: { past: string } };

/** A queue answer whose entries carry their phase. */
export type PhaseView = { entries: { phase: string }[] };

/** A queue answer whose entries carry their idle marks. */
export type IdleView = { entries: { idleSince?: number; idleBackground?: true }[] };

/** A queue answer whose entries are plain records. */
export type RecordsView = { entries: Record<string, unknown>[] };

/** A run's page answer, whose entry is a plain record. */
export type RecordView = { entry: Record<string, unknown> };

/** A queue answer whose entries carry their ticket changes and the talk they are drawn from. */
export type TalkView = { entries: { ticketChanges: unknown[]; talkFrom: Record<string, unknown> }[] };

/** A queue answer that may carry the CI spend, and whose entries carry their CI. */
export type CiQueueView = { ciSpend?: unknown; entries: { ci?: unknown }[] };

/** A queue answer whose entries carry their CI state. */
export type CiStateView = { entries: { ci?: { state: string } }[] };

/** A queue answer that may carry a CI budget, and whose entries carry their CI budget and state. */
export type CiBudgetView = { ciBudget?: number; entries: { ci?: { budget: number; state: string } }[] };
