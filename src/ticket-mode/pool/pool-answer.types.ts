import type { AutoAnswer } from "../queue/auto-answer-record.types.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import type { Ticket } from "../ticket-source/source.ts";
/** What the route is given: the answer, and the name the entry is headed with when the person gives one. */
export type Answer = Readonly<{ answer: string; who?: string }>;

/** What the route answers: the entry is in the ticket; `delivered` is whether the run was told, and `why` says why not. */
export type Answered = Readonly<{ written: true; delivered: boolean; why?: string }>;

/** What the run is told once the answer is in the ticket: the question, the answer as given, the heading the entry stands under, and whether it overrules an automatic answer (A11-438). */
export type Told = Readonly<{ question: string; answer: string; heading: string; overruled: boolean }>;

/** The answer to write into a ticket, and the automatic answer the person overrules, when there is one. `automatic` marks the board's own answer, which gives the `question` it answers. */
export type AskedAnswer = Readonly<{ given: Answer; overruling?: AutoAnswer; question?: string; automatic?: boolean }>;

/** An automatic answer as it is written into a ticket: the question, and what the Answer bullet says. */
export type AutomaticEntry = Readonly<{ question: string; answer: string }>;

/** A run with the answer asked of it, and the automatic answer the person overrules, when there is one. */
export type AnsweredEntry = Readonly<{ entry: Entry; given: Answer; overruling: AutoAnswer | undefined }>;

/** The answer sent to a run: the ticket key, the run, and what the run is told. */
export type SentAnswer = Readonly<{ key: string; entry: Entry; told: Told }>;

/** The answer as written into the ticket: the run, the ticket as the tracker holds it, the text written, when, and whether it overrules. */
export type WrittenAnswer = Readonly<{ entry: Entry; fresh: Ticket; description: string; at: number; after: "overruled" | "closed" | undefined }>;

/** A run whose automatic answer a person may overrule. */
export type OverrulableEntry = Entry & { autoAnswer: AutoAnswer };

/** An answer event as the run log holds it: who answered. */
export type AnswerEvent = { by?: string };

/** A refusal the answer route makes, with the reason it gives. */
export type RefusalCase = { outcome: Record<string, unknown> | null; message: RegExp };
